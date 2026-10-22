import { z } from 'zod'

/**
 * Schemas for the AI's structured output.
 *
 * The model is asked to return JSON matching these schemas. Responses are
 * validated server-side; malformed output never reaches the database.
 */

export const interviewLanguageSchema = z.enum(['en', 'hi', 'hinglish'])

/**
 * Gender of the device voice that speaks the assistant's replies. Detected
 * client-side when the assessment starts (from the installed TTS voices) and
 * persisted server-controlled — the model never chooses it. Used so the
 * assistant's first-person wording always matches the voice speaking it:
 * a female voice must not read masculine Hindi ("कर सकता हूँ").
 */
export const voiceGenderSchema = z.enum(['male', 'female'])

export type VoiceGender = z.infer<typeof voiceGenderSchema>

/**
 * Metadata for one uploaded photo or test report. Stored inside
 * `assessment_state.attachments` (server-controlled, never model-generated).
 * The bytes live in a private storage bucket for the fixed 24h window only;
 * `analysis` is the AI's short observation that is fed back into the
 * interview and report context — not a diagnosis.
 */
export const attachmentMetaSchema = z.object({
  id: z.string().uuid(),
  /** 'photo' for condition photos, 'report' for uploaded test reports. */
  kind: z.enum(['photo', 'report']),
  /** Original file name (sanitized, display-only). */
  name: z.string().max(200),
  storagePath: z.string().max(500),
  mime: z.string().max(100),
  /** AI observation / extracted values, or null when analysis failed. */
  analysis: z.string().max(2000).nullable().default(null),
  /** Links the attachment to the user message it was sent with (once sent). */
  clientMessageId: z.string().max(64).nullable().default(null),
  uploadedAt: z.string(),
})

export type AttachmentMeta = z.infer<typeof attachmentMetaSchema>

export const assessmentStateSchema = z.object({
  /** Locked for the whole assessment after the user picks it. */
  language: interviewLanguageSchema.default('en'),
  /** Gender of the speaking voice (server-managed, like `language`). */
  voiceGender: voiceGenderSchema.default('male'),
  chiefComplaint: z.string().max(600).nullable().default(null),
  /** Key facts gathered so far (onset, severity, associated symptoms, ...). */
  known: z.record(z.string(), z.string().max(600)).default({}),
  /** Important information still missing. */
  unknown: z.array(z.string().max(200)).default([]),
  /** Answers that conflict with earlier answers (surfaced, not silently dropped). */
  contradictory: z.array(z.string().max(400)).default([]),
  /** Questions already asked — used to avoid repetition. */
  askedQuestions: z.array(z.string().max(400)).default([]),
  /** Red-flag findings detected during the interview. */
  redFlags: z.array(z.string().max(300)).default([]),
  /** Uploaded photos / test reports (server-managed, never model-written). */
  attachments: z.array(attachmentMetaSchema).default([]),
  /** True when the user has enough information for a useful summary. */
  enoughInformation: z.boolean().default(false),
  /** User explicitly asked to stop or get a summary. */
  userRequestedSummary: z.boolean().default(false),
})

export type AssessmentState = z.infer<typeof assessmentStateSchema>

export const EMPTY_STATE: AssessmentState = assessmentStateSchema.parse({})

export const safetySchema = z.object({
  /** The AI believes urgent/emergency care may be needed. */
  urgent: z.boolean().default(false),
  reason: z.string().max(400).nullable().default(null),
})

export const chatTurnSchema = z.object({
  /** What the user sees: the next question or guidance. */
  reply: z.string().min(1).max(2500),
  /**
   * Only asked for voice input: the model's clean reading of the noisy
   * speech transcript it just interpreted. Persisted over the raw recognised
   * text (guarded) so the chat shows what the user actually said.
   */
  correctedUserText: z.string().max(4000).optional(),
  state: assessmentStateSchema,
  stage: z.enum(['interview', 'report_ready']).default('interview'),
  safety: safetySchema.default({ urgent: false, reason: null }),
})

export type ChatTurn = z.infer<typeof chatTurnSchema>

/**
 * Full health report (Phase 13). Every section is validated before saving.
 * Nullable sections are permitted so the AI is never forced to invent content.
 */
export const reportExplanationSchema = z.object({
  explanation: z.string().min(1).max(1600),
  whyConsidered: z.string().min(1).max(1200),
  uncertainty: z.string().min(1).max(800),
})

export const safetyUrgencySchema = z.object({
  level: z.enum(['emergency', 'prompt', 'routine', 'monitor']),
  statement: z.string().min(1).max(800),
})

export const healthReportSchema = z.object({
  summary: z.string().min(1).max(4000),
  reportedSymptoms: z.array(z.string().max(400)).default([]),
  timeline: z.string().max(2000).nullable().default(null),
  relevantAnswers: z.array(z.object({ question: z.string().max(400), answer: z.string().max(800) })).default([]),
  possibleExplanations: z.array(reportExplanationSchema).max(8).default([]),
  missingInformation: z.array(z.string().max(400)).default([]),
  associatedSymptoms: z.array(z.string().max(400)).default([]),
  safetyUrgency: safetyUrgencySchema,
  nextSteps: z.array(z.string().max(500)).default([]),
  questionsForClinician: z.array(z.string().max(400)).default([]),
  limitations: z.string().min(1).max(1200),
})

export type HealthReportOutput = z.infer<typeof healthReportSchema>

/**
 * Parse the model's reply. The model may wrap JSON in prose or code fences,
 * so we first try strict JSON, then attempt to extract the outermost object.
 */
export function parseModelJson<T>(raw: string, schema: z.ZodType<T>): T {
  const attempt = (s: string): T | null => {
    try {
      const parsed = schema.safeParse(JSON.parse(s))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  const direct = attempt(raw.trim())
  if (direct) return direct

  // Extract the first balanced {...} block.
  const start = raw.indexOf('{')
  if (start === -1) throw new Error('no JSON object found in model output')
  let depth = 0
  let inString = false
  let escape = false
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i]
    if (escape) {
      escape = false
      continue
    }
    if (ch === '\\') {
      escape = true
      continue
    }
    if (ch === '"') inString = !inString
    else if (!inString) {
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          const extracted = attempt(raw.slice(start, i + 1))
          if (extracted) return extracted
          throw new Error('extracted JSON failed schema validation')
        }
      }
    }
  }
  throw new Error('unbalanced JSON object in model output')
}
