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

export interface AccountDoctor {
  /** `doctors.id` row id. */
  id: string
  name: string
  /** Generated login id, e.g. `DOC-A7K2M9`. Null if credentials are missing. */
  doctorId: string | null
  password: string | null
  createdAt: string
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

/* ---- Doctor session (no Supabase Auth) --------------------------------- */

export interface DoctorSession {
  token: string
  doctorId: string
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
