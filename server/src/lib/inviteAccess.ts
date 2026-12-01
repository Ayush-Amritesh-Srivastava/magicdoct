import type { SupabaseClient } from '@supabase/supabase-js'
import { errors } from './errors.js'
import { logger } from './logger.js'
import { isExpired, type ConversationRow } from '../db/conversations.js'

/**
 * Invite-link access — the token IS the credential.
 *
 * A patient who opens the emailed link has no account (and must not need
 * one), so these helpers resolve access through the APPOINTMENT the token
 * mints, never through a user id:
 *
 *   token → appointment → conversation linked to that appointment
 *
 * That chain is what makes "one link = one assessment" hold across
 * browsers: every device presenting the same token reaches the same single
 * conversation, and a token can never reach anything else.
 */

/** Shape of every invite token (32 URL-safe chars in practice). */
export const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/

export interface InviteAppointment {
  id: string
  /** The practice account that booked — owner of invite-started rows. */
  user_id: string
}

/**
 * Map an invite token to its appointment. Returns null (never throws) when
 * the token is malformed or unknown — a dead link must degrade to 404, not
 * to a 500. Malformed tokens are rejected before any database query.
 *
 * Deliberately NOT filtered by userId: the appointment belongs to the
 * practice while the assessment may belong to the patient. The random
 * 32-char token is the capability that ties them together.
 */
export async function resolveAppointmentForInvite(
  supabase: SupabaseClient,
  inviteToken: string,
): Promise<InviteAppointment | null> {
  if (!INVITE_TOKEN_RE.test(inviteToken)) return null
  try {
    const { data, error } = await supabase
      .from('appointments')
      .select('id, user_id')
      .eq('invite_token', inviteToken)
      .maybeSingle()
    if (error) {
      logger.warn('invite_link_lookup_failed', { reason: error.message })
      return null
    }
    return (data as InviteAppointment | null) ?? null
  } catch (e) {
    logger.warn('invite_link_lookup_failed', {
      reason: e instanceof Error ? e.message : 'unknown',
    })
    return null
  }
}

/**
 * The one conversation this invite token may read or write — resolved
 * through its appointment, then checked against the requested id.
 *
 * Throws:
 *   - 404 when the token is dead, or the conversation is not linked to
 *     THIS appointment (the token grants nothing else — no existence leak);
 *   - 410 once the retention deadline has passed (visit + 6h), so a stale
 *     link reports "ended" instead of letting a finished assessment reopen.
 *
 * Returns the row (including `user_id`) so callers can act as the
 * conversation's owner for the owner-scoped helpers below.
 */
export async function getConversationForInvite(
  supabase: SupabaseClient,
  inviteToken: string,
  conversationId: string,
): Promise<ConversationRow> {
  const appointment = await resolveAppointmentForInvite(supabase, inviteToken)
  if (!appointment) throw errors.notFound('assessment')

  const { data, error } = await supabase
    .from('conversations')
    .select()
    .eq('id', conversationId)
    .maybeSingle()
  if (error) {
    logger.warn('invite_conversation_lookup_failed', { reason: error.message })
    throw errors.internal()
  }

  const conversation = data as ConversationRow | null
  if (!conversation || conversation.appointment_id !== appointment.id) {
    throw errors.notFound('assessment')
  }
  if (isExpired(conversation.expires_at)) throw errors.conversationExpired()
  return conversation
}
