import { ApiError } from './api'

/**
 * Frontend error convention: turn any thrown value into a short,
 * user-friendly message. Internal details never reach the UI.
 */
export function getErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    switch (e.code) {
      case 'session_expired':
        return 'Your session has expired. Please sign in again.'
      case 'conversation_expired':
        return 'This assessment has expired. You can start a new one.'
      case 'rate_limited':
        return 'Too many requests for a moment. Please wait a few seconds and try again.'
      default:
        return e.message
    }
  }
  if (e instanceof Error && e.message && !e.message.startsWith('Supabase is not configured')) {
    // Supabase client errors: keep only safe, known messages.
    return 'Something went wrong. Please try again.'
  }
  if (e instanceof Error && e.message.startsWith('Supabase is not configured')) {
    return e.message
  }
  return 'Something went wrong. Please try again.'
}

export function isNetworkError(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'network_error'
}
