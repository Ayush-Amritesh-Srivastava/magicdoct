/**
 * Error conventions.
 *
 * - `AppError` carries an HTTP status, a stable machine code, and a
 *   user-safe message. Internal details stay server-side (logged).
 * - Anything that is not an AppError becomes a generic 500 with a
 *   non-leaky message. Stack traces are never returned to clients.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly publicMessage: string,
    public readonly meta: Record<string, unknown> = {},
  ) {
    super(publicMessage);
    this.name = 'AppError';
  }
}

export const errors = {
  unauthorized: () =>
    new AppError(401, 'unauthorized', 'You need to sign in to continue.'),
  sessionExpired: () =>
    new AppError(401, 'session_expired', 'Your session has expired. Please sign in again.'),
  forbidden: () =>
    new AppError(403, 'forbidden', 'You do not have access to this resource.'),
  notFound: (what = 'resource') =>
    new AppError(404, 'not_found', `The requested ${what} was not found.`),
  conversationExpired: () =>
    new AppError(
      410,
      'conversation_expired',
      'This assessment has expired and its data is no longer available. You can start a new assessment.',
    ),
  validation: (detail?: string) =>
    new AppError(400, 'validation_error', detail ?? 'The request could not be validated.'),
  conflict: (message = 'That action conflicts with the current state.') =>
    new AppError(409, 'conflict', message),
  rateLimited: () =>
    new AppError(
      429,
      'rate_limited',
      'Too many requests in a short time. Please wait a moment and try again.',
    ),
  dailyLimit: () =>
    new AppError(
      429,
      'daily_limit',
      "You've reached your limit of 10 assessments for today (midnight to midnight, IST). Your daily limit resets tomorrow.",
    ),
  attachmentTooLarge: () =>
    new AppError(
      413,
      'attachment_too_large',
      'That photo is too large. Please upload an image up to 3 MB.',
    ),
  upstream: (what: string) =>
    new AppError(502, 'upstream_error', `${what} is temporarily unavailable. Please try again.`),
  upstreamTimeout: () =>
    new AppError(504, 'upstream_timeout', 'The request took too long. Please try again.'),
  aiUnavailable: () =>
    new AppError(
      503,
      'ai_unavailable',
      'The AI service is not configured on this server yet. See README for setup steps.',
    ),
  internal: () =>
    new AppError(500, 'internal_error', 'Something went wrong on our side. Please try again.'),
  /**
   * A migration has not been applied to this deployment. Worth its own code:
   * without it the feature just looks broken with a generic 500.
   */
  migrationPending: () =>
    new AppError(
      503,
      'migration_pending',
      'This feature is not available on this deployment yet — a database migration is missing. Apply the pending files in supabase/migrations/, then try again.',
    ),
};

export interface ErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
