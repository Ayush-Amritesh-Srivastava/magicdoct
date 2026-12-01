import type { SupabaseClient } from '@supabase/supabase-js'
import { config } from '../config.js'
import { errors } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import type { AssessmentState } from '../ai/schemas.js'
import { initialAssessmentState } from '../ai/interview.js'

/**
 * Data-access layer for conversations and messages (Phase 5 + 8).
 *
 * Every function takes the authenticated userId and filters by it
 * explicitly. RLS is the second line of defense; here ownership is
 * verified on the server regardless.
 */

export interface ConversationRow {
  id: string
  user_id: string
  created_at: string
  /** Visit + 6h when `appointment_id` is set, otherwise created + 24h. */
  expires_at: string
  last_activity_at: string
  status: 'active' | 'completed'
  current_stage: 'interview' | 'report_ready'
  assessment_state: AssessmentState
  appointment_id?: string | null
}

export interface MessageRow {
  id: string
  conversation_id: string
  user_id: string
  role: 'user' | 'assistant'
  content: string
  sequence_number: number
  client_message_id: string | null
  created_at: string
  expires_at: string
}

const RETENTION_HOURS = config.retentionHours

/** True when the row's fixed deadline has passed (server clock). */
export function isExpired(expiresAt: string, now = new Date()): boolean {
  return new Date(expiresAt).getTime() <= now.getTime()
}

/** Create a conversation. expires_at is set by the DB trigger (fixed 24h,
 * or appointment + 6h when `appointmentId` is supplied). */
export async function createConversation(
  supabase: SupabaseClient,
  userId: string,
  assessmentState = initialAssessmentState(),
  appointmentId?: string,
): Promise<ConversationRow> {
  const { data, error } = await supabase
    .from('conversations')
    .insert({
      user_id: userId,
      assessment_state: assessmentState,
      ...(appointmentId ? { appointment_id: appointmentId } : {}),
    })
    .select()
    .single()
  if (error) {
    logger.error('conversation_create_failed', { code: error.code, message: error.message, details: error.details, hint: error.hint })
    throw errors.internal()
  }
  return data as ConversationRow
}

/** Fetch a conversation the user owns, or throw a safe error. */
export async function getOwnedConversation(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<ConversationRow> {
  const { data, error } = await supabase
    .from('conversations')
    .select()
    .eq('id', conversationId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw errors.internal()
  // 404 for both "not yours" and "does not exist" — no existence leak.
  if (!data) throw errors.notFound('assessment')
  return data as ConversationRow
}

/** Like getOwnedConversation but enforces the fixed expiry (throws 410). */
export async function getOwnedUnexpiredConversation(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<ConversationRow> {
  const conv = await getOwnedConversation(supabase, userId, conversationId)
  if (isExpired(conv.expires_at)) throw errors.conversationExpired()
  return conv
}

/** Count conversations a user created at/after `sinceIso` (for the daily cap). */
export async function countConversationsSince(
  supabase: SupabaseClient,
  userId: string,
  sinceIso: string,
): Promise<number> {
  const { count, error } = await supabase
    .from('conversations')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', sinceIso)
  if (error) throw errors.internal()
  return typeof count === 'number' ? count : 0
}

/** The user's latest unexpired conversation, or null. */
export async function getLatestUnexpiredConversation(
  supabase: SupabaseClient,
  userId: string,
): Promise<ConversationRow | null> {
  const { data, error } = await supabase
    .from('conversations')
    .select()
    .eq('user_id', userId)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw errors.internal()
  return (data as ConversationRow) ?? null
}

/** Latest in-progress interview only — completed assessments are not resumed as new chats. */
export async function getLatestActiveInterview(
  supabase: SupabaseClient,
  userId: string,
): Promise<ConversationRow | null> {
  const { data, error } = await supabase
    .from('conversations')
    .select()
    .eq('user_id', userId)
    .eq('status', 'active')
    .eq('current_stage', 'interview')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw errors.internal()
  return (data as ConversationRow) ?? null
}

export interface ConversationSummary {
  id: string
  createdAt: string
  expiresAt: string
  lastActivityAt: string
  status: 'active' | 'completed'
  stage: 'interview' | 'report_ready'
  hasReport: boolean
}

/** Summaries for the dashboard. Expired rows are filtered out, and so are
 * invite-linked assessments: those belong to a patient's emailed link (their
 * owner may be the booking account), never to this account's own list. */
export async function listActiveConversations(
  supabase: SupabaseClient,
  userId: string,
): Promise<ConversationSummary[]> {
  const [convRes, reportRes] = await Promise.all([
    supabase
      .from('conversations')
      .select('id, created_at, expires_at, last_activity_at, status, current_stage')
      .eq('user_id', userId)
      .is('appointment_id', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false }),
    supabase.from('reports').select('conversation_id').eq('user_id', userId),
  ])
  if (convRes.error) throw errors.internal()
  if (reportRes.error) throw errors.internal()

  const withReport = new Set((reportRes.data ?? []).map((r) => r.conversation_id))

  return ((convRes.data ?? []) as unknown as Omit<ConversationSummary, 'hasReport'>[]).map((c) => ({
    ...c,
    hasReport: withReport.has(c.id),
  }))
}

/** Ordered messages of a conversation (owner + unexpired only). */
export async function listMessages(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<MessageRow[]> {
  const { data, error } = await supabase
    .from('messages')
    .select()
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .gt('expires_at', new Date().toISOString())
    .order('sequence_number', { ascending: true })
  if (error) throw errors.internal()
  return (data ?? []) as MessageRow[]
}

/**
 * Ordered messages of a conversation by `conversation_id` ALONE — for
 * callers that already proved access through the appointment chain (the
 * invite token or a doctor's own appointment), where the patient's user id
 * is irrelevant and must not be part of the query. Still unexpired-only:
 * the retention deadline applies to every reader.
 */
export async function listMessagesForConversation(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<MessageRow[]> {
  const { data, error } = await supabase
    .from('messages')
    .select()
    .eq('conversation_id', conversationId)
    .gt('expires_at', new Date().toISOString())
    .order('sequence_number', { ascending: true })
  if (error) throw errors.internal()
  return (data ?? []) as MessageRow[]
}

/** Next sequence number for a conversation (max + 1). */
export async function nextSequenceNumber(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from('messages')
    .select('sequence_number')
    .eq('conversation_id', conversationId)
    .order('sequence_number', { ascending: false })
    .limit(1)
  if (error) throw errors.internal()
  const top = data?.[0]?.sequence_number
  return typeof top === 'number' ? top + 1 : 0
}

export interface InsertMessageInput {
  conversationId: string
  userId: string
  role: 'user' | 'assistant'
  content: string
  sequenceNumber: number
  clientMessageId?: string | null
}

/**
 * Insert a message. Returns the created row.
 * Duplicate client_message_id (idempotent retry) is surfaced as null so the
 * caller can treat it as already-saved rather than an error.
 */
export async function insertMessage(
  supabase: SupabaseClient,
  input: InsertMessageInput,
): Promise<MessageRow | null> {
  const { data, error } = await supabase
    .from('messages')
    .insert({
      conversation_id: input.conversationId,
      user_id: input.userId,
      role: input.role,
      content: input.content,
      sequence_number: input.sequenceNumber,
      client_message_id: input.clientMessageId ?? null,
    })
    .select()
    .maybeSingle()

  if (error) {
    // 23505 = unique_violation (duplicate client_message_id / sequence).
    if (error.code === '23505') return null
    throw errors.internal()
  }
  return data as MessageRow | null
}

/** Find an existing message by its idempotency key (for safe retries). */
export async function findByClientMessageId(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  clientMessageId: string,
): Promise<MessageRow | null> {
  const { data, error } = await supabase
    .from('messages')
    .select()
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .eq('client_message_id', clientMessageId)
    .maybeSingle()
  if (error) throw errors.internal()
  return (data as MessageRow) ?? null
}

/**
 * Replace a persisted message's content — used to store the AI's clean
 * reading of a noisy voice transcript over the raw recognised text.
 * Returns the updated row, or null when no row matched (caller keeps the old
 * content; a failed cleanup must never break the turn).
 */
export async function updateMessageContent(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  messageId: string,
  content: string,
): Promise<MessageRow | null> {
  const { data, error } = await supabase
    .from('messages')
    .update({ content })
    .eq('id', messageId)
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .select()
    .maybeSingle()
  if (error) throw errors.internal()
  return (data as MessageRow) ?? null
}

/** Update conversation assessment state + stage after a turn. */
export async function updateConversationState(
  supabase: SupabaseClient,
  conversationId: string,
  userId: string,
  patch: { assessment_state?: AssessmentState; current_stage?: 'interview' | 'report_ready'; status?: 'active' | 'completed' },
): Promise<void> {
  const { error } = await supabase
    .from('conversations')
    .update(patch)
    .eq('id', conversationId)
    .eq('user_id', userId)
  if (error) throw errors.internal()
}

export { RETENTION_HOURS }
