import { apiFetch } from '@/lib/api'
import type { Appointment } from '@/lib/database.types'

/**
 * Appointment booking + assessment-invite API.
 *
 * Every authenticated call carries the user's Supabase access token; the
 * server re-verifies it and re-checks ownership before touching a row.
 * `fetchInvite` is deliberately token-free — the patient has no account
 * yet when they open the emailed link.
 */

/** What the booking form collects (camelCase, mirrors the server schema). */
export interface AppointmentInput {
  patientName: string
  patientEmail: string
  /**
   * Preferred: calendar date (`YYYY-MM-DD`) + time slot (`HH:mm`) from the
   * doctor's published availability — the server resolves the instant in
   * the practice's timezone.
   */
  scheduledDate?: string
  slot?: string
  /** ISO-8601 — `Date#toISOString()`. Used when no date+slot pair is sent. */
  scheduledFor?: string
  reason?: string
  /** The doctor this visit is with (a row from `doctors`). */
  doctorId?: string
}

/** The appointment plus the link the patient is sent. */
export interface BookedAppointment {
  appointment: Appointment
  inviteUrl: string
  /** False when no SMTP relay is configured (dev transport). */
  emailConfigured: boolean
}

export interface AppointmentList {
  appointments: Appointment[]
  emailConfigured: boolean
}

export interface InvitePreviewResult {
  /** The exact message the patient would receive. Nothing was delivered. */
  preview: DevEmailPreview
  inviteUrl: string
  emailConfigured: boolean
}

export interface DevEmailPreview {
  to: string
  replyTo?: string
  subject: string
  text: string
  html: string
}

/** Public, unauthenticated preview of an emailed invite link. */
export interface InvitePreview {
  patientName: string
  scheduledFor: string
  reason: string | null
  practiceName: string
  doctorName: string
  /** Practice timezone, so the page matches the time the email quoted. */
  timeZone: string
}

export async function listAppointments(token: string): Promise<AppointmentList> {
  return apiFetch<AppointmentList>('/api/appointments', { token })
}

export async function createAppointment(
  input: AppointmentInput,
  token: string,
): Promise<BookedAppointment> {
  return apiFetch<BookedAppointment>('/api/appointments', {
    method: 'POST',
    body: input,
    token,
  })
}

/** Renders the assessment email for an appointment without sending it. */
export async function previewInvite(
  appointmentId: string,
  token: string,
): Promise<InvitePreviewResult> {
  return apiFetch<InvitePreviewResult>(`/api/appointments/${appointmentId}/preview`, {
    method: 'POST',
    token,
  })
}

/**
 * Cancel a booking. Deleting the row also revokes its invite token, so the
 * patient's emailed link stops working immediately.
 */
export async function deleteAppointment(appointmentId: string, token: string): Promise<void> {
  await apiFetch<void>(`/api/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'DELETE',
    token,
  })
}

/**
 * Look up an invite by its token. Unauthenticated by design — the patient
 * opens this from their email before they have an account.
 */
export async function fetchInvite(token: string, signal?: AbortSignal): Promise<InvitePreview> {
  const res = await apiFetch<{ invite: InvitePreview }>(
    `/api/invites/${encodeURIComponent(token)}`,
    { token: '', signal },
  )
  return res.invite
}

/** The link to copy/share — always the app's own origin, so it works on any port. */
export function inviteUrl(token: string): string {
  return `${window.location.origin}/invite/${token}`
}
