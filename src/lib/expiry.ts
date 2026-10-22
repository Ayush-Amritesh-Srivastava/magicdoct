import { z } from 'zod'

/**
 * Expiry helpers.
 *
 * The SERVER / DATABASE clock is authoritative. These client helpers are
 * only used to decide what to display (e.g. a countdown, an "expired" badge).
 * Actual access control is enforced by RLS policies and the backend, both of
 * which check expiry server-side — a tampered browser clock cannot unlock
 * anything.
 */
export const RETENTION_HOURS = 24

export function parseIso(iso: string): Date {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid timestamp: ${iso}`)
  return d
}

export function isExpired(expiresAt: string, now: Date = new Date()): boolean {
  return parseIso(expiresAt).getTime() <= now.getTime()
}

export function msUntil(expiresAt: string, now: Date = new Date()): number {
  return Math.max(0, parseIso(expiresAt).getTime() - now.getTime())
}

/** Human-friendly remaining time, e.g. "23h 59m" or "42m". */
export function formatRemaining(expiresAt: string, now: Date = new Date()): string {
  const ms = msUntil(expiresAt, now)
  if (ms <= 0) return 'expired'
  const totalMinutes = Math.floor(ms / 60_000)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function formatDateTime(iso: string): string {
  return parseIso(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

// ---------- Row validation (defensive; data also comes via typed client) ----------

export const conversationRowSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  created_at: z.string(),
  expires_at: z.string(),
  last_activity_at: z.string(),
  status: z.enum(['active', 'completed']),
  current_stage: z.enum(['interview', 'report_ready']),
  assessment_state: z.record(z.string(), z.unknown()),
})

export const messageRowSchema = z.object({
  id: z.string().uuid(),
  conversation_id: z.string().uuid(),
  user_id: z.string().uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  sequence_number: z.number().int().nonnegative(),
  client_message_id: z.string().nullable().optional(),
  created_at: z.string(),
  expires_at: z.string(),
})

export type ConversationRow = z.infer<typeof conversationRowSchema>
export type MessageRow = z.infer<typeof messageRowSchema>
