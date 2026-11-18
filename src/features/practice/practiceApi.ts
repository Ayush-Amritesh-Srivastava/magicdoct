import { apiFetch, ApiError } from '@/lib/api'
import { getSupabase } from '@/lib/supabase'
import type { Doctor, Practice } from '@/lib/database.types'

/** Shown when a migration has not been applied to the deployment. */
const MIGRATION_PENDING =
  'This feature is not available on this deployment yet — a database migration is missing. Apply the pending files in supabase/migrations/, then try again.'

/** One doctor in the organisation profile (migration 0007). */
export interface DoctorInput {
  name: string
}

/** Everything the organisation-profile setup form collects (camelCase). */
export interface PracticeInput {
  name: string
  /** The organisation's doctors — at least one. The first is the primary. */
  doctors: DoctorInput[]
  addressLine1: string
  addressLine2?: string
  city: string
  postalCode: string
  country: string
  phone?: string
  timezone: string
}

/**
 * The signed-in user's practice, or null when they have not created one
 * yet — "no practice" is the locked state, not an error.
 *
 * Reads go DIRECTLY to Supabase with the user's own session; RLS only ever
 * returns the owner's row. The write lives in `createPractice` below and
 * goes through the backend, which re-verifies the JWT.
 */
export async function fetchPractice(userId: string): Promise<Practice | null> {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('practices')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) {
    // PostgREST reports a missing table as PGRST205. Same root cause as the
    // server's 503 — surfaced here so the setup page can say what to do.
    if (error.code === 'PGRST205' || error.code === '42P01') {
      throw new ApiError(503, 'migration_pending', MIGRATION_PENDING)
    }
    throw error
  }
  return (data as Practice | null) ?? null
}

/**
 * The practice's doctors, for the booking form's doctor selector.
 *
 * Read DIRECTLY under RLS like `fetchPractice` — the owner only ever sees
 * their own doctors. Returns `[]` (never throws) when migration 0007 has
 * not been applied, so a missing migration degrades the booking form to
 * "no doctor selected" instead of breaking the page.
 */
export async function fetchDoctors(userId: string): Promise<Doctor[]> {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('doctors')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })

  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01') return []
    throw error
  }
  return (data as Doctor[]) ?? []
}

/**
 * Create the practice account, which unlocks the practice sections.
 * The server rejects a second practice for the same user with 409.
 */
export async function createPractice(input: PracticeInput, token: string): Promise<Practice> {
  const res = await apiFetch<{ practice: Practice }>('/api/account/practice', {
    method: 'POST',
    body: input,
    token,
  })
  return res.practice
}

/**
 * Replace the organisation's doctor list (settings page — the setup form
 * only runs once). The first name becomes the practice's primary doctor.
 *
 * Goes through the backend: the server re-verifies the JWT, checks the
 * practice belongs to this user, and reports a missing migration 0007 as a
 * friendly `migration_pending` instead of a 500.
 */
export async function updateDoctors(doctors: DoctorInput[], token: string): Promise<DoctorInput[]> {
  const res = await apiFetch<{ doctors: DoctorInput[] }>('/api/account/practice/doctors', {
    method: 'PUT',
    body: { doctors },
    token,
  })
  return res.doctors
}
