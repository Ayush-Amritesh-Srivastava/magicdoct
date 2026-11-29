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
  /** Practice/organisation account creation — unlocks the practice sections. */
  setup: '/setup',
  /** Book a visit, mint an invite code, and email the patient their link. */
  appointments: '/appointments',
  /** Snippets for connecting your own database to the appointment data. */
  connect: '/connect',
  /** Public landing page for the emailed link — no auth required to view. */
  inviteRaw: '/invite/:token',
  invite: (token: string) => `/invite/${token}`,
  privacy: '/privacy',
  /**
   * Doctor sign-in: the organisation's doctors enter the generated
   * DOC-XXXXXX id + password (no Supabase account involved).
   */
  doctorLogin: '/doctor/login',
  /** A signed-in doctor's own view — their schedule, nearest first. */
  doctor: '/doctor',
  notFound: '*',
} as const
