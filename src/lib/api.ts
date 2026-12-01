/**
 * Typed fetch wrapper for the MagicDoct backend (server/).
 * Every call carries the user's Supabase access token; the server
 * re-verifies it, plus ownership and expiration, on each request.
 *
 * Invite-mode calls (an assessment opened from the emailed link, with no
 * account) instead carry `inviteToken`, which the server treats as the
 * capability credential for that one assessment.
 */

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? ''

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

interface ApiErrorBody {
  error?: { code?: string; message?: string }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
  body?: unknown
  /** Supabase access token — '' for invite-mode calls (no session). */
  token: string
  /** Invite capability from the emailed link; sent as `x-invite-token`. */
  inviteToken?: string
  signal?: AbortSignal
}

export async function apiFetch<T>(path: string, options: ApiOptions): Promise<T> {
  const { method = 'GET', body, token, inviteToken, signal } = options

  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      signal,
      headers: {
        // Public endpoints (invite preview) pass no token — don't send an
        // empty Bearer header, some proxies reject it.
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(inviteToken ? { 'x-invite-token': inviteToken } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, 'network_error', 'Network error. Check your connection and try again.')
  }

  if (response.status === 204) return undefined as T

  const isJson = response.headers.get('content-type')?.includes('application/json')
  const data = isJson ? await response.json().catch(() => null) : null

  if (!response.ok) {
    const err = (data as ApiErrorBody | null)?.error
    throw new ApiError(
      response.status,
      err?.code ?? 'unknown_error',
      err?.message ?? 'Something went wrong. Please try again.',
    )
  }

  return data as T
}

/**
 * Transient SERVER failures worth one automatic retry. The server dedupes
 * sends by clientMessageId, so re-sending the identical payload is always
 * safe — it can only complete the turn, never duplicate it.
 *
 * Network drops (status 0) and 4xx are excluded: the former won't succeed
 * until the connection is back (a manual retry suits it), and the latter
 * would fail identically forever (validation, daily limit, expired…).
 */
export function isTransientApiError(e: unknown): boolean {
  return e instanceof ApiError && (e.status >= 500 || e.code === 'rate_limited')
}
