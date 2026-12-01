import { Router } from 'express'
import { z } from 'zod'
import { config } from '../config.js'
import { requireAuthOrInvite } from '../middleware/auth.js'
import { rateLimit } from '../middleware/rateLimit.js'
import { validateBody } from '../middleware/validate.js'
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js'
import { errors } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { INVITE_TOKEN_RE, getConversationForInvite, resolveAppointmentForInvite } from '../lib/inviteAccess.js'
import { isGroqConfigured } from '../ai/groq.js'
import { runChatTurn } from '../ai/turn.js'
import { buildChatMessages, applySafetyToState, initialAssessmentState, languageFromState, resolveInterviewConclusion, resolveTranscriptCorrection } from '../ai/interview.js'
import { emergencyGuidance, urgentGuidance, openingAssistantMessage, nonMedicalNotice, isClearlyNonMedical } from '../ai/language.js'
import { interviewLanguageSchema, voiceGenderSchema, type AssessmentState, type AttachmentMeta, type VoiceGender } from '../ai/schemas.js'
import { screenForRedFlags, combineUrgency } from '../ai/safety.js'
import { generateAndStoreReport } from '../services/reportGenerate.js'
import { withTurnLock } from '../lib/turnLock.js'
import * as db from '../db/conversations.js'

export const chatRouter = Router()

const MAX_CONTENT_LEN = 4000

/**
 * Start of the current "12am to 12am" daily window in the app's timezone
 * (default IST). Used to cap the number of new assessments per account per
 * calendar day. Returns an ISO timestamp (UTC) of that local midnight.
 */
export function startOfDailyWindow(now: Date, utcOffsetMinutes: number): string {
  // Shift the instant into the local wall-clock zone, find local midnight,
  // then shift back to a real instant. No DST to worry about: IST is fixed.
  const localMs = now.getTime() + utcOffsetMinutes * 60_000
  const local = new Date(localMs)
  const midnightLocal = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
    0, 0, 0, 0,
  )
  return new Date(midnightLocal - utcOffsetMinutes * 60_000).toISOString()
}

const sendMessageSchema = z.object({
  conversationId: z.string().uuid(),
  content: z.string().min(1).max(MAX_CONTENT_LEN),
  // Client-supplied idempotency key: prevents duplicate messages on retry.
  clientMessageId: z.string().min(8).max(64),
  /**
   * Attachments uploaded earlier (via POST /chat/attachment) that belong to
   * this message. Their server-side analysis is injected into the AI context
   * as "[Attached ...]" so the interview and report can use them.
   */
  attachmentIds: z.array(z.string().uuid()).max(5).optional(),
  /**
   * The message came from voice input: its wording may be recognition noise,
   * so the AI reinterprets it and its clean reading replaces the raw text
   * (guarded server-side — same message, numbers untouched).
   */
  speechInput: z.boolean().optional(),
})

const startConversationSchema = z
  .object({
    /** Required when starting a brand-new assessment after the language picker. */
    language: interviewLanguageSchema.optional(),
    /** Create a new conversation even if a completed one still exists. */
    forceNew: z.boolean().optional(),
    /** Gender of the device's speaking voice — stored like `language`. */
    voiceGender: voiceGenderSchema.optional(),
    /**
     * Invite token from the emailed link. When present the conversation is
     * linked to that appointment, so its retention becomes visit + 6h
     * instead of created + 24h (see migration 0006).
     */
    inviteToken: z.string().regex(INVITE_TOKEN_RE).optional(),
  })
  .default({})

/**
 * POST /api/chat/message
 *
 * Flow: auth → validate → rate-limit → [turn lock] ownership+expiry →
 * persist user message (idempotent) → deterministic safety screen →
 * AI turn (validated, one automatic retry) → persist assistant reply →
 * respond.
 *
 * If the AI fails AFTER the user message is saved, we return a safe error;
 * the message stays (it is real). The client retries with the same
 * clientMessageId: the handler finds the saved message WITHOUT a reply and
 * re-runs the AI turn — the row and the turn are never duplicated.
 */
chatRouter.post(
  '/chat/message',
  requireAuthOrInvite,
  rateLimit(),
  validateBody(sendMessageSchema),
  async (req, res, next) => {
    try {
      const { conversationId, content: sentText, clientMessageId, attachmentIds, speechInput } =
        req.body as z.infer<typeof sendMessageSchema>
      const supabase = getSupabaseAdmin()

      if (!isGroqConfigured()) throw errors.aiUnavailable()

      // Serialize turns per conversation: a retry racing an in-flight turn
      // would otherwise start a second one and produce two replies.
      const body = await withTurnLock(conversationId, async () => {
        // Access + fixed expiry (server clock), read inside the lock so
        // stage/ownership can't go stale behind a running turn. Invite mode
        // proves access through the appointment chain instead of a session;
        // either way the conversation's owner is who we act as.
        const conversation = req.inviteToken
          ? await getConversationForInvite(supabase, req.inviteToken, conversationId)
          : await db.getOwnedUnexpiredConversation(supabase, req.user!.id, conversationId)
        const userId = conversation.user_id
        const completed =
          conversation.current_stage === 'report_ready' || conversation.status === 'completed'

        /** First assistant reply after `msg`, if any. */
        const replyAfter = async (msg: { id: string; sequence_number: number }) => {
          const followups = await db.listMessages(supabase, userId, conversationId)
          return followups.find((m) => m.role === 'assistant' && m.sequence_number > msg.sequence_number) ?? null
        }

        // Idempotency + crash recovery: this exact message may already exist
        // because a previous attempt failed AFTER persisting it (or because a
        // concurrent retry raced the insert).
        const existing = await db.findByClientMessageId(supabase, conversationId, userId, clientMessageId)
        const content = existing ? existing.content : sentText
        let userMessage = existing

        if (existing) {
          const reply = await replyAfter(existing)
          if (reply) {
            return {
              conversationId,
              userMessage: existing,
              assistantMessage: reply,
              stage: conversation.current_stage,
              deduplicated: true,
            }
          }
          // Saved but unanswered — an earlier AI call failed after
          // persistence. Fall through and run the turn again; the user row
          // is never re-inserted. (This is the "Retry reply" path.)
        } else if (completed) {
          throw errors.validation('This assessment is already complete.')
        } else {
          // 1) Persist the user message BEFORE calling the AI.
          const userSeq = await db.nextSequenceNumber(supabase, conversationId)
          const inserted = await db.insertMessage(supabase, {
            conversationId,
            userId,
            role: 'user',
            content,
            sequenceNumber: userSeq,
            clientMessageId,
          })
          if (inserted) {
            userMessage = inserted
          } else {
            // Unique violation raced with a concurrent retry — treat as saved.
            const saved = await db.findByClientMessageId(supabase, conversationId, userId, clientMessageId)
            if (!saved) throw errors.internal()
            const reply = await replyAfter(saved)
            if (reply) {
              return {
                conversationId,
                userMessage: saved,
                assistantMessage: reply,
                stage: conversation.current_stage,
                deduplicated: true,
              }
            }
            userMessage = saved
          }
        }

        // 2) Deterministic red-flag screen (backend safety layer). Screens the
        //    persisted text, so retries screen exactly what the model will see.
        const screen = screenForRedFlags(content)
        const language = languageFromState(conversation.assessment_state)

        // Link any attachments to this message (server-controlled state; the
        // model never writes this field). Each id must belong to this user and
        // conversation and not already be linked to another message.
        const state = (conversation.assessment_state ?? initialAssessmentState(language)) as AssessmentState
        // Gender of the voice that speaks replies — set at conversation start
        // (server-controlled like `language`; `male` on older rows).
        const voiceGender: VoiceGender = state.voiceGender === 'female' ? 'female' : 'male'
        let linkedAttachments: AttachmentMeta[] = []
        if (attachmentIds?.length) {
          const byId = new Map((Array.isArray(state.attachments) ? state.attachments : []).map((a) => [a.id, a]))
          linkedAttachments = attachmentIds
            .map((id) => byId.get(id))
            .filter((a): a is AttachmentMeta => a !== undefined && a.clientMessageId === null)
          if (linkedAttachments.length) {
            const linked = new Set(linkedAttachments.map((a) => a.id))
            const next: AssessmentState = {
              ...state,
              attachments: (Array.isArray(state.attachments) ? state.attachments : []).map((a) =>
                linked.has(a.id) ? { ...a, clientMessageId } : a,
              ),
            }
            await db.updateConversationState(supabase, conversationId, userId, { assessment_state: next })
            Object.assign(state, next)
          }
        }

        // 3) Build context for the AI. Attachments whose analysis succeeded are
        //    injected as "[Attached ...]" lines on the matching user message.
        const messages = await db.listMessages(supabase, userId, conversationId)
        const analysisByMessageId = new Map<string, AttachmentMeta[]>()
        for (const a of Array.isArray(state.attachments) ? state.attachments : []) {
          if (a.clientMessageId && a.analysis) {
            const list = analysisByMessageId.get(a.clientMessageId) ?? []
            list.push(a)
            analysisByMessageId.set(a.clientMessageId, list)
          }
        }
        const transcript = messages.map((m) => {
          const atts = m.client_message_id ? (analysisByMessageId.get(m.client_message_id) ?? []) : []
          const injected = atts
            .map((a) => {
              const label = a.kind === 'report' ? 'test report' : 'photo'
              return `[Attached ${label} — AI-observed (not a diagnosis): ${a.analysis}]`
            })
            .join('\n')
          return {
            role: m.role,
            content: injected ? `${m.content}\n${injected}` : m.content,
          }
        })

        // 4) Urgency short-circuit: do not delay emergency guidance with an
        //    AI round-trip that might downplay it.
        if (screen.urgent) {
          const emergency = emergencyGuidance(language)
          const assistantSeq = await db.nextSequenceNumber(supabase, conversationId)
          const assistantMessage = await db.insertMessage(supabase, {
            conversationId,
            userId,
            role: 'assistant',
            content: emergency,
            sequenceNumber: assistantSeq,
          })
          const flaggedState = applySafetyToState(state, screen.reason, language)
          await db.updateConversationState(supabase, conversationId, userId, {
            assessment_state: flaggedState,
          })
          logger.info('urgent_flag_triggered', { conversationId })
          return {
            conversationId,
            userMessage,
            assistantMessage,
            urgency: { urgent: true, guidance: emergency },
          }
        }

        // 5) AI turn — one automatic retry on transient/malformed model output.
        //    For voice input the model also returns its clean reading of the
        //    transcript it just interpreted (same message, numbers untouched —
        //    the guard rejects anything that rewrites facts).
        const turn = await runChatTurn(
          buildChatMessages(transcript, language, { voiceGender, speechInput }),
        )
        const corrected = speechInput ? resolveTranscriptCorrection(content, turn.correctedUserText) : null
        if (corrected && userMessage) {
          const updated = await db.updateMessageContent(
            supabase,
            conversationId,
            userId,
            userMessage.id,
            corrected,
          )
          userMessage = updated ?? { ...userMessage, content: corrected }
        }
        // Downstream checks read the INTERPRETED message when a correction
        // landed — the clean reading is now what the interview is about.
        const interpreted = corrected ?? content
        // Re-screen the corrected text: interpretation can surface a red flag
        // the raw noise hid, and prompt-level reasons are merged either way.
        const postScreen = corrected ? screenForRedFlags(corrected) : screen
        const effectiveScreen = corrected
          ? { urgent: postScreen.urgent, reason: postScreen.reason ?? screen.reason }
          : screen

        // 6) Merge safety: deterministic screen beats AI self-assessment.
        const urgency = combineUrgency(effectiveScreen, turn.safety.urgent, turn.safety.reason)
        const urgentText = urgentGuidance(language)
        const isNonMedical = isClearlyNonMedical(interpreted)
        let replyText = isNonMedical ? nonMedicalNotice(language) : turn.reply
        if (urgency.urgent && !isNonMedical) {
          replyText = `${urgentText}\n\n${turn.reply}`
        }
        // Each assistant message is exactly one question — count them as the
        // questions asked so far, to enforce the 10-15 depth deterministically.
        const questionsAsked = transcript.filter((m) => m.role === 'assistant').length
        const userAskedConclude = /\b(report|summary|conclude|kya hua|kya bimari|what('s| is) (wrong|happening)|stop|bas|enough)\b/i.test(interpreted)
        const modelWantsConclusion =
          turn.stage === 'report_ready' || turn.state.enoughInformation || turn.state.userRequestedSummary
        const concluded = resolveInterviewConclusion({
          questionsAsked,
          modelWantsConclusion,
          userRequestedConclusion: userAskedConclude,
          urgent: urgency.urgent,
          isNonMedical,
        })
        const stage = concluded ? 'report_ready' : 'interview'
        const finalState = applySafetyToState(
          {
            ...turn.state,
            // Server-managed fields — the model never writes them: carry the
            // current (possibly just-linked) attachments and the stored
            // speaking-voice gender through unchanged.
            voiceGender,
            attachments: state.attachments ?? [],
            enoughInformation: concluded || turn.state.enoughInformation,
          },
          effectiveScreen.reason,
          language,
        )

        // 7) Persist assistant message + updated state.
        const assistantSeq = await db.nextSequenceNumber(supabase, conversationId)
        const assistantMessage = await db.insertMessage(supabase, {
          conversationId,
          userId,
          role: 'assistant',
          content: replyText,
          sequenceNumber: assistantSeq,
        })
        if (!assistantMessage) throw errors.internal()

        await db.updateConversationState(supabase, conversationId, userId, {
          assessment_state: finalState,
          current_stage: stage,
          ...(stage === 'report_ready' ? { status: 'completed' as const } : {}),
        })

        let reportReady = false
        if (stage === 'report_ready') {
          try {
            await generateAndStoreReport(supabase, userId, conversationId)
            reportReady = true
          } catch (e) {
            logger.warn('auto_report_failed', { conversationId, reason: e instanceof Error ? e.message : 'unknown' })
          }
        }

        return {
          conversationId,
          userMessage,
          assistantMessage,
          stage,
          reportReady,
          urgency: urgency.urgent ? { urgent: true, guidance: urgentText } : { urgent: false },
        }
      })

      res.json(body)
    } catch (e) {
      next(e)
    }
  },
)

/** POST /api/chat/conversation — resume in-progress, or start after a language choice. */
chatRouter.post(
  '/chat/conversation',
  requireAuthOrInvite,
  validateBody(startConversationSchema),
  async (req, res, next) => {
    try {
      const supabase = getSupabaseAdmin()
      const { language, forceNew, voiceGender } = req.body as z.infer<
        typeof startConversationSchema
      >
      const inviteToken = req.inviteToken

      // Resolve the appointment BEFORE locking, so the lock can be keyed on
      // it: one invite link → ONE assessment across every browser, tab, and
      // account that opens it. A dead token is a dead link (404) — never a
      // silent fallback to some unrelated assessment.
      const appointment = inviteToken
        ? await resolveAppointmentForInvite(supabase, inviteToken)
        : null
      if (inviteToken && !appointment) throw errors.notFound('assessment')

      // Serialize start/resume per assessment: the same invite link opened
      // in several tabs races the "does one already exist?" check, and
      // without this lock each tab would create its own assessment.
      const lockKey = appointment ? `appointment:${appointment.id}` : `user:${req.user!.id}`
      const body = await withTurnLock(lockKey, async () => {
        // One invite link → ONE assessment (whatever tab gets here first):
        // reuse any conversation already linked to this appointment — in
        // progress OR completed. A patient who already submitted cannot
        // submit again through the same link.
        if (appointment) {
          const linked = await findLinkedConversation(supabase, appointment.id)
          if (linked) {
            logger.info('invite_conversation_reused', {
              appointmentId: appointment.id,
              conversationId: linked.id,
            })
            return {
              conversationId: linked.id,
              createdAt: linked.created_at,
              expiresAt: linked.expires_at,
              resumed: true,
              needsLanguage: false,
            }
          }
        }

        // Owner of a NEW invite assessment: the signed-in account when there
        // is one, otherwise the practice that booked the visit — the patient
        // never needs an account. Invite-linked rows are excluded from the
        // dashboard's assessment list either way, so patient data stays out
        // of the organisation's own list.
        const ownerUserId = req.user?.id ?? appointment?.user_id ?? null
        if (!ownerUserId) throw errors.unauthorized()

        // Explicit new assessment only after the user picked a language.
        if (forceNew) {
          if (!language) throw errors.validation('Choose a language to start a new assessment.')

          // Daily cap: at most N new assessments per account, 12am to 12am
          // (app tz). Regular account assessments only — an invite is bound
          // to one appointment and must never be blocked by the booking
          // account's quota (the practice would cap every patient it books).
          if (!appointment) {
            const sinceIso = startOfDailyWindow(new Date(), config.dailyAssessment.utcOffsetMinutes)
            const createdToday = await db.countConversationsSince(supabase, ownerUserId, sinceIso)
            if (createdToday >= config.dailyAssessment.limit) {
              logger.info('daily_assessment_limit_hit', { userId: ownerUserId, createdToday })
              throw errors.dailyLimit()
            }
          }

          // Invite link → link the conversation to its appointment so the DB
          // sets the deadline to visit + 6h (migration 0006).
          return await createWithOpening(
            supabase,
            ownerUserId,
            language,
            voiceGender,
            appointment?.id ?? null,
          )
        }

        // Invite link with no assessment yet → the language picker, never an
        // unrelated conversation (it must be linked to this appointment).
        if (inviteToken) {
          return { conversationId: null, needsLanguage: true, resumed: false }
        }

        // Never auto-create. Resume an in-progress interview if there is one.
        const interview = await db.getLatestActiveInterview(supabase, ownerUserId)
        if (interview) {
          return {
            conversationId: interview.id,
            createdAt: interview.created_at,
            expiresAt: interview.expires_at,
            resumed: true,
            needsLanguage: false,
          }
        }

        // A completed assessment still exists — do not spawn a new one.
        const latest = await db.getLatestUnexpiredConversation(supabase, ownerUserId)
        if (latest) {
          return {
            conversationId: latest.id,
            createdAt: latest.created_at,
            expiresAt: latest.expires_at,
            resumed: true,
            needsLanguage: false,
          }
        }

        return { conversationId: null, needsLanguage: true, resumed: false }
      })

      res.json(body)
    } catch (e) {
      next(e)
    }
  },
)

/**
 * The conversation already linked to this appointment — the single
 * assessment an invite link may ever start. Returns the newest one (there
 * should be at most one; the appointment-keyed lock keeps it that way).
 *
 * Deliberately NOT filtered by user id: the conversation may belong to the
 * patient's own account (they were signed in) or to the booking practice
 * (they were not) — the appointment is the only authority for "which one".
 * Expired rows are returned too: the client's transcript fetch then reports
 * 410 instead of letting a stale link start over.
 */
async function findLinkedConversation(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  appointmentId: string,
): Promise<{ id: string; created_at: string; expires_at: string } | null> {
  try {
    const { data, error } = await supabase
      .from('conversations')
      .select('id, created_at, expires_at')
      .eq('appointment_id', appointmentId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) {
      logger.warn('linked_conversation_lookup_failed', { reason: error.message })
      return null
    }
    return (data as { id: string; created_at: string; expires_at: string } | null) ?? null
  } catch (e) {
    logger.warn('linked_conversation_lookup_failed', {
      reason: e instanceof Error ? e.message : 'unknown',
    })
    return null
  }
}

async function createWithOpening(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  userId: string,
  language: z.infer<typeof interviewLanguageSchema>,
  voiceGender: VoiceGender = 'male',
  appointmentId: string | null = null,
) {
  const conv = await db.createConversation(
    supabase,
    userId,
    initialAssessmentState(language, voiceGender),
    appointmentId ?? undefined,
  )

  await db.insertMessage(supabase, {
    conversationId: conv.id,
    userId,
    role: 'assistant',
    // The greeting is gendered like every later reply — it must match the
    // voice that will read it aloud.
    content: openingAssistantMessage(language, voiceGender),
    sequenceNumber: 0,
  })

  return {
    conversationId: conv.id,
    createdAt: conv.created_at,
    expiresAt: conv.expires_at,
    resumed: false,
    needsLanguage: false,
    language,
  }
}

/** GET /api/chat/conversation/:id/messages — restore transcript. */
chatRouter.get('/chat/conversation/:id/messages', requireAuthOrInvite, async (req, res, next) => {
  try {
    const rawId = req.params.id
    const conversationId = Array.isArray(rawId) ? rawId[0] : rawId
    if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) throw errors.notFound('assessment')

    const supabase = getSupabaseAdmin()
    // Invite mode proves access through the appointment chain (404 for a
    // dead/foreign token, 410 past retention); a session reads its own row.
    const conversation = req.inviteToken
      ? await getConversationForInvite(supabase, req.inviteToken, conversationId)
      : await db.getOwnedUnexpiredConversation(supabase, req.user!.id, conversationId)
    const messages = await db.listMessagesForConversation(supabase, conversationId)

    res.json({
      conversationId,
      createdAt: conversation.created_at,
      expiresAt: conversation.expires_at,
      stage: conversation.current_stage,
      assessmentState: conversation.assessment_state,
      messages,
    })
  } catch (e) {
    next(e)
  }
})
