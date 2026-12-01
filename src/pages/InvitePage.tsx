import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CalendarClock, Stethoscope } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { fetchInvite, type InvitePreview } from '@/features/appointments/appointmentsApi'
import { Button, buttonVariants } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/**
 * Public landing page for the emailed assessment link.
 *
 * Deliberately unauthenticated and outside the app shell: the patient has
 * no account yet when they open it. It reveals appointment identity only —
 * never an email address, address, or phone — and the token itself is a
 * 32-character capability, so a wrong guess just 404s.
 *
 * Starting the assessment needs NO sign-in: the invite token travels with
 * the chat URL and is the credential for the whole assessment (server-side
 * `requireAuthOrInvite`), so one link runs one assessment in any browser.
 */
export default function InvitePage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()

  const [invite, setInvite] = useState<InvitePreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) {
      setError('This invitation link is not valid.')
      setLoading(false)
      return
    }

    const controller = new AbortController()
    setLoading(true)
    setError(null)
    fetchInvite(token, controller.signal)
      .then(setInvite)
      .catch((e) => {
        if (controller.signal.aborted) return
        if (e instanceof ApiError && e.status === 404) {
          setError('This invitation link is no longer valid. Ask your clinic to send a new one.')
        } else {
          setError(getErrorMessage(e))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [token])

  function startAssessment() {
    // Carry the invite token into the chat URL: it links the conversation to
    // this appointment (retention: visit + 6h, migration 0006) AND is the
    // credential for the whole assessment — no account, no sign-in.
    navigate(`${routes.chatNew}&invite=${encodeURIComponent(token)}`)
  }

  const when = invite
    ? formatVisit(invite.scheduledFor, invite.timeZone)
    : ''

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <Spinner label="Opening your invitation" />
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-12">
      <Link
        to={routes.home}
        className="text-lg font-semibold tracking-tight text-primary"
        aria-label="MagicDoct home"
      >
        MagicDoct
      </Link>

      <Card className="w-full max-w-lg">
        <CardHeader>
          <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-primary-light text-primary">
            <Stethoscope className="size-6" aria-hidden="true" />
          </span>
          <CardTitle className="text-center text-2xl">
            {invite ? `Your assessment for ${invite.practiceName}` : 'Invitation'}
          </CardTitle>
          <CardDescription className="text-center">
            {invite
              ? `${invite.doctorName} has asked you to complete a short assessment before your visit.`
              : 'Open the link from your email to continue.'}
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-5">
          {error && (
            <Alert variant="destructive" live>
              <AlertTitle>This link did not open</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {invite && (
            <>
              <div className="rounded-md border border-border bg-muted/40 p-4 text-sm">
                <p className="font-medium">
                  Hi {invite.patientName.split(' ')[0]}, your appointment is booked.
                </p>
                <p className="mt-2 flex items-center gap-2 text-muted-foreground">
                  <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
                  {when}
                </p>
                {invite.reason && (
                  <p className="mt-2 text-muted-foreground">Reason: {invite.reason}</p>
                )}
              </div>

              <Button className="w-full" size="lg" onClick={startAssessment}>
                Start your assessment
              </Button>

              <p className="text-center text-sm text-muted-foreground">
                No account needed — your link opens the assessment directly, and it can only be
                completed once.
              </p>

              <p className="text-center text-xs text-muted-foreground">
                Your answers are automatically removed 6 hours after your appointment, so nothing
                is kept on file afterwards.
              </p>
            </>
          )}

          {!invite && !error && (
            <Link to={routes.home} className={buttonVariants({ variant: 'outline' })}>
              Back to home
            </Link>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

/** Same wall-clock rendering the email quoted, in the practice's zone. */
function formatVisit(iso: string, timeZone?: string): string {
  const date = new Date(iso)
  try {
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'full',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}
