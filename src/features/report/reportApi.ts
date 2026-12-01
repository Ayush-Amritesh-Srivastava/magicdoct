import { getSupabase } from '@/lib/supabase'
import { apiFetch, ApiError } from '@/lib/api'
import type { HealthReport } from '@/lib/database.types'

/**
 * Report feature API.
 *
 * Every call goes through the BACKEND (server/), which re-verifies the JWT
 * with Supabase Auth, then re-checks ownership and the fixed 24h expiry with
 * the service-role key before touching the database. The browser never reads
 * report rows or storage objects directly, and the Groq key never reaches the
 * client bundle.
 *
 * Response shapes below mirror server/src/routes/report.ts exactly.
 */

export interface ReportFetched {
  reportId: string
  conversationId: string
  createdAt: string
  expiresAt: string
  report: HealthReport
}

export interface ReportGenerated {
  reportId: string
  expiresAt: string
  report: HealthReport
}

export interface PdfSignedUrl {
  url: string
  expiresInSec: number
  expiresAt: string
}

async function requireToken(): Promise<string> {
  const token = (await getSupabase().auth.getSession()).data.session?.access_token
  if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.')
  return token
}

/**
 * Credentials for one call: the session token normally — or, when an invite
 * token is present, no session at all (the emailed link is the credential,
 * so the patient can read their own report without an account).
 */
async function credentials(inviteToken?: string): Promise<{ token: string; inviteToken?: string }> {
  if (inviteToken) return { token: '', inviteToken }
  return { token: await requireToken() }
}

/** Fetch an existing report for a conversation the user owns (owner + unexpired). */
export async function fetchReport(
  conversationId: string,
  opts?: { inviteToken?: string },
): Promise<ReportFetched> {
  const auth = await credentials(opts?.inviteToken)
  return apiFetch<ReportFetched>(`/api/report/${encodeURIComponent(conversationId)}`, {
    method: 'GET',
    ...auth,
  })
}

/**
 * Generate the structured report for a conversation. Idempotent on the server:
 * if a report already exists for the conversation, the existing one is returned.
 */
export async function generateReport(
  conversationId: string,
  opts?: { inviteToken?: string },
): Promise<ReportGenerated> {
  const auth = await credentials(opts?.inviteToken)
  return apiFetch<ReportGenerated>('/api/report/generate', {
    method: 'POST',
    body: { conversationId },
    ...auth,
  })
}

/**
 * Get a short-lived signed URL for the authorized PDF download. The URL's
 * validity never extends past the retention window (capped server-side).
 */
export async function getPdfSignedUrl(
  conversationId: string,
  opts?: { inviteToken?: string },
): Promise<PdfSignedUrl> {
  const auth = await credentials(opts?.inviteToken)
  return apiFetch<PdfSignedUrl>(`/api/report/${encodeURIComponent(conversationId)}/pdf`, {
    method: 'GET',
    ...auth,
  })
}
