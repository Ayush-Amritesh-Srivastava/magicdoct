/**
 * Route table — single source of truth for navigation targets.
 * Client-side guards are UX only; the server re-verifies auth/ownership/expiry.
 */
export const routes = {
  home: '/',
  signIn: '/signin',
  signUp: '/signup',
  /** Where Supabase redirects after an email-confirmation link is clicked. */
  authCallback: '/auth/callback',
  /** Where the password-reset email link lands. */
  resetPassword: '/reset-password',
  dashboard: '/dashboard',
  chat: '/chat',
  chatNew: '/chat?new=1',
  report: (id: string) => `/report/${id}`,
  reportRaw: '/report/:id',
  settings: '/settings',
  privacy: '/privacy',
  notFound: '*',
} as const
