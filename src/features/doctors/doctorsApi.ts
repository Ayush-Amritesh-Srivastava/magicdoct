/**
 * Organisation doctors and the doctor's own login.
 *
 * Two very different callers live here:
 *
 *  - `fetch/create/deleteAccountDoctors` — the organisation admin, sending
 *    the user's Supabase JWT. Adding a doctor sends ONLY a name; the
 *    server generates the `DOC-XXXXXX` id and password and stores them in a
 *    CSV in Supabase Storage, which is what these functions read back.
 *
 *  - `loginDoctor` and friends — a doctor signing in with that id and
 *    password. The server verifies the pair against the CSV and returns a
 *    signed token; there is no Supabase Auth account involved. The token is
 *    kept in localStorage for the session TTL and sent as a Bearer token.
 */
import { apiFetch, ApiError } from '@/lib/api'
import { getSupabase } from '@/lib/supabase'
import type { DoctorAvailability } from '@/lib/database.types'
import type { ReportFetched } from '@/features/report/reportApi'

export type { DoctorAvailability }

export interface AccountDoctor {
  /** `doctors.id` row id. */
  id: string
  name: string
  /** Generated login id, e.g. `DOC-A7K2M9`. Null if credentials are missing. */
  doctorId: string | null
  password: string | null
  createdAt: string
  /** Working days → time slots (HH:mm). `{}` until published. */
  availability: DoctorAvailability
}

export interface DoctorAppointment {
  id: string
  patient_name: string
  patient_email: string
  scheduled_for: string
  reason: string | null
  invite_status: string
  /** Patient invite token — lets the doctor re-share the link in person. */
  invite_token?: string | null
  doctorName: string
  upcoming: boolean
  /** Booking-order number inside this time slot (1 = first booked). */
  priority?: number
  /** How many appointments share this exact time slot. */
  slotCount?: number
  report: { conversationId: string; createdAt: string; expiresAt: string } | null
}

/** The signed-in organisation user's access token (throws when absent). */
export async function requireUserToken(): Promise<string> {
  const token = (await getSupabase().auth.getSession()).data.session?.access_token
  if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.')
  return token
}

export async function fetchAccountDoctors(): Promise<AccountDoctor[]> {
  const res = await apiFetch<{ doctors: AccountDoctor[] }>('/api/account/doctors', {
    token: await requireUserToken(),
  })
  return res.doctors
}

/** Add a doctor from its NAME only — id + password come back generated. */
export async function createAccountDoctor(name: string): Promise<AccountDoctor> {
  const res = await apiFetch<{ doctor: AccountDoctor }>('/api/account/doctors', {
    method: 'POST',
    body: { name },
    token: await requireUserToken(),
  })
  return res.doctor
}

export async function deleteAccountDoctor(id: string): Promise<void> {
  await apiFetch<void>(`/api/account/doctors/${id}`, {
    method: 'DELETE',
    token: await requireUserToken(),
  })
}

/**
 * Save a doctor's working days and per-day time slots
 * (`{ mon: ['09:00','10:30'], … }`). An empty object clears the schedule.
 */
export async function updateDoctorAvailability(
  id: string,
  availability: DoctorAvailability,
): Promise<DoctorAvailability> {
  const res = await apiFetch<{ availability: DoctorAvailability }>(
    `/api/account/doctors/${id}/availability`,
    {
      method: 'PUT',
      body: { availability },
      token: await requireUserToken(),
    },
  )
  return res.availability
}

/* ---- Shared schedule helpers (mirror the server) ------------------------ */

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type DayKey = (typeof DAY_KEYS)[number]

export const DAY_LABELS: Record<DayKey, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
}

/** 24h wall-clock slot, `HH:mm`. */
export const SLOT_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export function isValidSlot(value: string): boolean {
  return SLOT_RE.test(value)
}

/** Weekday of a `YYYY-MM-DD` calendar date — the date alone decides it. */
export function weekdayKey(dateStr: string): DayKey | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return null
  const date = new Date(`${dateStr}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  return DAY_KEYS[(date.getUTCDay() + 6) % 7]
}

/** The slots the doctor works on the weekday of `dateStr`, or null. */
export function slotsForDate(
  availability: DoctorAvailability | undefined,
  dateStr: string,
): string[] | null {
  const day = weekdayKey(dateStr)
  if (!day || !availability) return null
  const slots = availability[day]
  return slots && slots.length ? [...slots] : null
}

/* ---- Doctor session (no Supabase Auth) --------------------------------- */

export interface DoctorSession {
  token: string
  doctorId: string
  /** `doctors.id` row — scopes the schedule to this doctor. */
  rowId?: string
  name: string
  practiceName: string
}

const SESSION_STORAGE_KEY = 'magicdoct.doctorSession'

export function loadDoctorSession(): DoctorSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as DoctorSession
    if (!parsed?.token || !parsed.doctorId) return null
    return parsed
  } catch {
    return null
  }
}

export function storeDoctorSession(session: DoctorSession): void {
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
}

export function clearDoctorSession(): void {
  window.localStorage.removeItem(SESSION_STORAGE_KEY)
}

function doctorToken(): string {
  const session = loadDoctorSession()
  if (!session) throw new ApiError(401, 'unauthorized', 'Please sign in as a doctor to continue.')
  return session.token
}

export async function loginDoctor(doctorId: string, password: string): Promise<DoctorSession> {
  const res = await apiFetch<{ token: string; doctor: Omit<DoctorSession, 'token'> }>('/api/doctors/login', {
    method: 'POST',
    body: { doctorId, password },
    token: '',
  })
  const session: DoctorSession = { token: res.token, ...res.doctor }
  storeDoctorSession(session)
  return session
}

/** Confirms the stored token still works (and that the doctor still exists). */
export async function fetchDoctorMe(): Promise<DoctorSession> {
  const res = await apiFetch<{ doctor: Omit<DoctorSession, 'token'> }>('/api/doctors/me', {
    token: doctorToken(),
  })
  const session: DoctorSession = { token: doctorToken(), ...res.doctor }
  storeDoctorSession(session)
  return session
}

export async function fetchDoctorAppointments(): Promise<DoctorAppointment[]> {
  const res = await apiFetch<{ appointments: DoctorAppointment[] }>('/api/doctors/appointments', {
    token: doctorToken(),
  })
  return res.appointments
}

/* ---- Viewer: read-only transcript + report for one appointment --------- */

export interface DoctorConversationMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  sequenceNumber: number
  createdAt: string
}

export interface DoctorConversationView {
  /** null when the patient hasn't started the assessment from the link. */
  conversation: {
    id: string
    createdAt: string
    expiresAt: string
    status: string
    currentStage: string
  } | null
  /** Retention deadline passed — transcript withheld, status only. */
  expired: boolean
  messages: DoctorConversationMessage[]
  /**
   * Photos/files the patient attached — the files themselves stay behind
   * patient-only signed URLs, so the doctor view shows the count only.
   */
  attachmentCount: number
}

export interface DoctorReportView {
  /** Same shape as the owner's GET /api/report/:conversationId, or null. */
  report: ReportFetched | null
  /** Retention deadline passed — report withheld. */
  expired: boolean
}

/** The linked assessment's transcript, view-only (doctor session auth). */
export async function fetchDoctorConversation(
  appointmentId: string,
  signal?: AbortSignal,
): Promise<DoctorConversationView> {
  return apiFetch<DoctorConversationView>(
    `/api/doctors/appointments/${encodeURIComponent(appointmentId)}/conversation`,
    { token: doctorToken(), signal },
  )
}

/** The linked assessment's report, view-only (doctor session auth). */
export async function fetchDoctorReport(
  appointmentId: string,
  signal?: AbortSignal,
): Promise<DoctorReportView> {
  return apiFetch<DoctorReportView>(
    `/api/doctors/appointments/${encodeURIComponent(appointmentId)}/report`,
    { token: doctorToken(), signal },
  )
}
