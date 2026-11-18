/**
 * Patient (invite-started) assessments are chrome-free by design: no app
 * sidebar, no top bar, no footer, and no links into the organisation's
 * dashboard — the patient has no business there.
 *
 * The marker is one of two query params:
 *   * `invite` — the raw token from the emailed link, present from the
 *     moment the patient lands on /chat (including the language picker),
 *     before any conversation exists;
 *   * `as=patient` — written by ChatPage once the invite token has been
 *     consumed, so the marker survives for the rest of the assessment and
 *     for the report screen that follows.
 *
 * Shared by AppShell (which drops the chrome) and by ChatPage/ReportPage
 * (which drop their own "Dashboard" links).
 */
export function isPatientAssessment(params: URLSearchParams): boolean {
  return params.get('as') === 'patient' || params.has('invite')
}
