import { getSupabase } from '@/lib/supabase'
import { apiFetch, ApiError } from '@/lib/api'
import type { Message } from '@/lib/database.types'

/**
 * Chat feature API.
 *
 * Every call goes through the BACKEND (server/), which re-verifies the JWT
 * with Supabase Auth, then re-checks ownership and the fixed 24h expiry with
 * the service-role key before touching the database. The browser never writes
 * chat rows directly, and the Groq key never reaches the client bundle.
 *
 * Response shapes below mirror server/src/routes/chat.ts exactly.
 */

export type Stage = 'interview' | 'report_ready'
export type InterviewLanguage = 'en' | 'hi' | 'hinglish'

export interface ConversationStarted {
  conversationId: string | null
  createdAt?: string
  expiresAt?: string
  resumed: boolean
  needsLanguage?: boolean
  language?: InterviewLanguage
}

export interface Transcript {
  conversationId: string
  createdAt: string
  expiresAt: string
  stage: Stage
  assessmentState: Record<string, unknown>
  messages: Message[]
}

export interface Urgency {
  urgent: boolean
  /** Emergency guidance text, present only when urgent is true. */
  guidance?: string
}

export type AttachmentKind = 'photo' | 'report'

export interface Attachment {
  id: string
  kind: AttachmentKind
  name: string
  mime: string
  /** Private-bucket path; only used to request a signed URL via the server. */
  storagePath: string
  analysis: string | null
  clientMessageId: string | null
  uploadedAt: string
}

export interface AttachmentUploaded {
  attachment: Attachment
}

export interface SignedUrl {
  url: string
}

export interface MessageSent {
  conversationId: string
  userMessage: Message
  assistantMessage: Message | null
  /** True when this was an idempotent retry that did not create a new row. */
  deduplicated?: boolean
  stage?: Stage
  reportReady?: boolean
  urgency?: Urgency
}

async function requireToken(): Promise<string> {
  const token = (await getSupabase().auth.getSession()).data.session?.access_token
  if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.')
  return token
}

/**
 * Credentials for one call: the session token normally — or, when an invite
 * token is present, no session at all (the invite link itself is the
 * credential, so the assessment runs without an account).
 */
async function credentials(inviteToken?: string): Promise<{ token: string; inviteToken?: string }> {
  if (inviteToken) return { token: '', inviteToken }
  return { token: await requireToken() }
}

/**
 * Resume an in-progress assessment, return a completed one, or signal that
 * the client should show the language picker (never auto-creates).
 *
 * With `inviteToken` the server resolves THE assessment linked to that
 * appointment — the same link always reaches the same one assessment, in
 * any browser, and a submitted one resumes instead of starting again.
 */
export async function startOrResumeConversation(input?: {
  language?: InterviewLanguage
  forceNew?: boolean
  /**
   * Invite token from the emailed assessment link. Sent with `forceNew`
   * after the language choice: the conversation is then linked to that
   * appointment (retention: visit + 6h instead of created + 24h) and owned
   * without any sign-in.
   */
  inviteToken?: string
  /**
   * Gender of this device's speaking voice (detected from installed TTS
   * voices). Persisted with the conversation so every reply — including the
   * opening greeting — matches the voice that reads it aloud.
   */
  voiceGender?: 'male' | 'female'
}): Promise<ConversationStarted> {
  // The invite token travels ONLY as the `x-invite-token` header (like every
  // other invite-mode call), never in the body: a garbled link then fails as
  // a plain 404 the UI already renders, instead of surfacing schema internals.
  const { inviteToken, ...body } = input ?? {}
  const auth = await credentials(inviteToken)
  return apiFetch<ConversationStarted>('/api/chat/conversation', {
    method: 'POST',
    body,
    ...auth,
  })
}

/** Restore the full transcript for a conversation the user owns (or one the invite token grants). */
export async function fetchTranscript(
  conversationId: string,
  opts?: { inviteToken?: string },
): Promise<Transcript> {
  const auth = await credentials(opts?.inviteToken)
  return apiFetch<Transcript>(`/api/chat/conversation/${encodeURIComponent(conversationId)}/messages`, {
    method: 'GET',
    ...auth,
  })
}

/**
 * Send one user message and get the AI's adaptive follow-up.
 *
 * `clientMessageId` is an idempotency key: the server stores it under a unique
 * constraint, so retrying the same logical message after a network error can
 * never duplicate a row.
 *
 * `attachmentIds` (optional) are ids of photos/reports uploaded earlier via
 * `uploadAttachment`; their server-side analysis is fed to the AI.
 */
export async function sendMessage(input: {
  conversationId: string
  content: string
  clientMessageId: string
  attachmentIds?: string[]
  /**
   * True when this text came from the microphone: the server then lets the
   * AI reinterpret recognition noise and stores its clean reading over the
   * raw transcript (numbers and medical facts are never rewritten).
   */
  speechInput?: boolean
  /** Invite credential for a no-login assessment (kept out of the body). */
  inviteToken?: string
}): Promise<MessageSent> {
  const { inviteToken, ...body } = input
  const auth = await credentials(inviteToken)
  return apiFetch<MessageSent>('/api/chat/message', {
    method: 'POST',
    body,
    ...auth,
  })
}

/**
 * Upload one photo or test report for an in-progress assessment.
 *
 * `data` is base64 (no `data:` prefix). The server validates type/size,
 * stores the bytes in a private bucket (24h retention), runs AI analysis,
 * and returns the attachment to send with the next message.
 */
export async function uploadAttachment(input: {
  conversationId: string
  kind: AttachmentKind
  name: string
  data: string
  /** Invite credential for a no-login assessment (kept out of the body). */
  inviteToken?: string
}): Promise<AttachmentUploaded> {
  const { inviteToken, ...body } = input
  const auth = await credentials(inviteToken)
  return apiFetch<AttachmentUploaded>('/api/chat/attachment', {
    method: 'POST',
    body,
    ...auth,
  })
}

/** Short-lived signed URL to display an uploaded attachment. */
export async function signAttachment(
  storagePath: string,
  opts?: { inviteToken?: string },
): Promise<SignedUrl> {
  const auth = await credentials(opts?.inviteToken)
  return apiFetch<SignedUrl>('/api/chat/attachment/sign', {
    method: 'POST',
    body: { storagePath },
    ...auth,
  })
}
