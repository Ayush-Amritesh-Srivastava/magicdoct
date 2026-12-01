import { getSupabase } from '@/lib/supabase'
import { isExpired } from '@/lib/expiry'
import { apiFetch, ApiError } from '@/lib/api'
import type { Conversation } from '@/lib/database.types'

/**
 * Client-side conversation reads.
 *
 * These go DIRECTLY to Supabase with the user's own session; Row Level
 * Security guarantees only the owner's, unexpired rows come back. There is
 * no insert/delete here on purpose — writes go through the backend, which
 * enforces ownership + expiry authoritatively.
 */

export interface DashboardConversation extends Conversation {
  expired: boolean
  hasReport: boolean
}

/** Fetch the signed-in user's unexpired conversations (RLS-enforced).
 *
 * Invite-linked assessments are included on purpose: a patient starting one
 * from an emailed link with no session leaves the booking account as owner,
 * so those rows belong on this dashboard — it is where the org reviews and
 * deletes them (matching the empty-state copy below the list). */
export async function fetchActiveConversations(userId: string): Promise<Conversation[]> {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('conversations')
    .select('*')
    .eq('user_id', userId)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data ?? []) as Conversation[]
}

/** Load a single conversation the user owns, or null. */
export async function fetchConversation(userId: string, conversationId: string): Promise<Conversation | null> {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null
  const conv = data as Conversation
  // RLS already filters expired rows, but treat expired as absent too.
  if (isExpired(conv.expires_at)) return null
  return conv
}

/** Which of the given conversations already have a report. */
async function fetchReportConversationIds(userId: string): Promise<Set<string>> {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('reports')
    .select('conversation_id')
    .eq('user_id', userId)
    .gt('expires_at', new Date().toISOString())

  if (error) throw error
  return new Set((data ?? []).map((r) => (r as { conversation_id: string }).conversation_id))
}

/** Conversations enriched with report presence, for the dashboard. */
export async function fetchDashboardConversations(userId: string): Promise<DashboardConversation[]> {
  const [conversations, reportIds] = await Promise.all([
    fetchActiveConversations(userId),
    fetchReportConversationIds(userId),
  ])
  return conversations.map((c) => ({
    ...c,
    expired: isExpired(c.expires_at),
    hasReport: reportIds.has(c.id),
  }))
}

/** User-initiated deletion of an assessment, its messages, reports, and PDF. */
export async function deleteConversation(conversationId: string): Promise<void> {
  const token = (await getSupabase().auth.getSession()).data.session?.access_token
  if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.')
  await apiFetch<void>(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    method: 'DELETE',
    token,
  })
}
