import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ClipboardCopy,
  FileText,
  Hourglass,
  Lock,
  Plus,
  RefreshCw,
  Stethoscope,
  TimerReset,
  Trash2,
} from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { usePractice } from '@/features/practice/PracticeProvider'
import { deleteConversation, fetchDashboardConversations, type DashboardConversation } from '@/features/conversations/conversationApi'
import { fetchAccountDoctors, type AccountDoctor } from '@/features/doctors/doctorsApi'
import { listAppointments } from '@/features/appointments/appointmentsApi'
import type { Appointment } from '@/lib/database.types'
import { formatDateTime, formatRemaining } from '@/lib/expiry'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/**
 * Organisation dashboard.
 *
 * Two jobs only: (1) the doctor-login card + the list of generated doctor
 * credentials, so the org can hand each doctor their id/password; and (2) the
 * organisation's own assessments with a Delete action. There is deliberately
 * no "Continue"/"Start new assessment" here — continuing an assessment is
 * the patient's job (they hold the emailed invite link), and new ones are
 * started by patients from their invite.
 */
export default function DashboardPage() {
  const { user, session, configured } = useAuth()
  const { practice, loading: practiceLoading } = usePractice()
  const [items, setItems] = useState<DashboardConversation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const [doctors, setDoctors] = useState<AccountDoctor[] | null>(null)
  const [doctorsError, setDoctorsError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [nextVisits, setNextVisits] = useState<Appointment[] | null>(null)
  const [visitsError, setVisitsError] = useState<string | null>(null)

  // No practice account yet → the practice-scoped sections stay locked.
  const needsSetup = !practiceLoading && !practice

  const load = useCallback(async () => {
    if (!user) return
    setError(null)
    setLoading(true)
    try {
      setItems(await fetchDashboardConversations(user.id))
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [user])

  const loadDoctors = useCallback(async () => {
    if (!user || needsSetup) return
    setDoctorsError(null)
    try {
      setDoctors(await fetchAccountDoctors())
    } catch (e) {
      setDoctorsError(getErrorMessage(e))
    }
  }, [user, needsSetup])

  const loadVisits = useCallback(async () => {
    if (!user || needsSetup || !session?.access_token) return
    setVisitsError(null)
    try {
      const res = await listAppointments(session.access_token)
      const now = Date.now()
      // Nearest first — the same reading order as the doctor's schedule.
      setNextVisits(
        res.appointments
          .filter((a) => Date.parse(a.scheduled_for) >= now)
          .sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for)),
      )
    } catch (e) {
      setVisitsError(getErrorMessage(e))
    }
  }, [user, session, needsSetup])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadDoctors()
  }, [loadDoctors])

  useEffect(() => {
    void loadVisits()
  }, [loadVisits])

  /** Two-step confirm: first click arms, second click inside the card deletes. */
  async function onDelete(c: DashboardConversation) {
    if (deletingId !== c.id) {
      setDeletingId(c.id)
      setDeleteError(null)
      return
    }
    setDeleteError(null)
    try {
      await deleteConversation(c.id)
      setItems((prev) => (prev ?? []).filter((item) => item.id !== c.id))
    } catch (e) {
      setDeleteError(getErrorMessage(e))
    } finally {
      setDeletingId(null)
    }
  }

  async function onCopy(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedId(key)
      window.setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 1500)
    } catch {
      // Clipboard blocked — the value is on screen anyway.
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <Link to={routes.home} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" /> Home
      </Link>

      {/* Welcome */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Welcome back</h1>
        <p className="mt-1 text-muted-foreground">
          {user?.email ? `Signed in as ${user.email}` : 'Your organisation dashboard.'}
        </p>
      </div>

      {!configured && (
        <Alert variant="warning" className="mt-6">
          <AlertTitle>Supabase is not configured</AlertTitle>
          <AlertDescription>
            Copy <code>.env.example</code> to <code>.env</code>, add your Supabase URL and anon key, then restart. See
            the README for setup steps.
          </AlertDescription>
        </Alert>
      )}

      {/* Practice-account prompt */}
      {needsSetup && (
        <Alert variant="warning" className="mt-6">
          <AlertTitle>Your practice account is not set up yet</AlertTitle>
          <AlertDescription>
            Add your practice name, doctor, and address once to unlock the rest of the sidebar. This is your
            organisation's profile, not a health record.
            <span className="mt-3 block">
              <Link to={routes.setup} className={buttonVariants({ size: 'sm' })}>
                <Lock className="size-4" aria-hidden="true" />
                Set up your practice
              </Link>
            </span>
          </AlertDescription>
        </Alert>
      )}

      {/* Doctor login + credentials */}
      {!needsSetup && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Stethoscope className="size-5 text-primary" aria-hidden="true" />
              Doctor login
            </CardTitle>
            <CardDescription>
              Your doctors sign in with a generated id and password — no email account needed. Give each doctor their
              credentials below (also available in{' '}
              <Link to={routes.settings} className="text-primary underline-offset-4 hover:underline">
                Account settings
              </Link>
              ).
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              <Link to={routes.doctorLogin} className={buttonVariants({ size: 'sm' })}>
                <Stethoscope className="size-4" aria-hidden="true" />
                Doctor sign in
              </Link>
            </div>

            {doctorsError && (
              <Alert variant="destructive" live>
                <AlertTitle>Could not load your doctors</AlertTitle>
                <AlertDescription className="flex items-center gap-3">
                  <span>{doctorsError}</span>
                  <Button variant="outline" size="sm" onClick={() => void loadDoctors()}>
                    <RefreshCw className="size-4" aria-hidden="true" />
                    Retry
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {!doctorsError && doctors === null && (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-12 rounded-lg" />
                <Skeleton className="h-12 rounded-lg" />
              </div>
            )}

            {!doctorsError && doctors !== null && (
              <ul className="flex flex-col gap-2">
                {doctors.map((d) => (
                  <li
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2"
                  >
                    <span className="font-medium">{d.name}</span>
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <code className="rounded bg-background px-2 py-1 font-mono">{d.doctorId ?? '—'}</code>
                      <button
                        type="button"
                        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                        onClick={() => void onCopy(d.doctorId ?? '', `id-${d.id}`)}
                        aria-label={`Copy doctor id for ${d.name}`}
                      >
                        {copiedId === `id-${d.id}` ? (
                          <Check className="size-4 text-primary" aria-hidden="true" />
                        ) : (
                          <ClipboardCopy className="size-4" aria-hidden="true" />
                        )}
                        Copy id
                      </button>
                      <code className="rounded bg-background px-2 py-1 font-mono">{d.password ?? '—'}</code>
                      <button
                        type="button"
                        className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                        onClick={() => void onCopy(d.password ?? '', `pw-${d.id}`)}
                        aria-label={`Copy password for ${d.name}`}
                      >
                        {copiedId === `pw-${d.id}` ? (
                          <Check className="size-4 text-primary" aria-hidden="true" />
                        ) : (
                          <ClipboardCopy className="size-4" aria-hidden="true" />
                        )}
                        Copy password
                      </button>
                    </span>
                  </li>
                ))}
                {doctors.length === 0 && (
                  <li className="text-sm text-muted-foreground">
                    No doctors yet — add one in{' '}
                    <Link to={routes.settings} className="text-primary underline-offset-4 hover:underline">
                      Account settings
                    </Link>
                    .
                  </li>
                )}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {/* Next appointments — the nearest visit first, same order the doctor sees. */}
      {!needsSetup && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CalendarDays className="size-5 text-primary" aria-hidden="true" />
              Next appointments
            </CardTitle>
            <CardDescription>Your upcoming visits, nearest first.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {visitsError && (
              <Alert variant="destructive" live>
                <AlertDescription className="flex items-center gap-3">
                  <span>{visitsError}</span>
                  <Button variant="outline" size="sm" onClick={() => void loadVisits()}>
                    <RefreshCw className="size-4" aria-hidden="true" />
                    Retry
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {nextVisits === null && !visitsError && (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-10 rounded-lg" />
                <Skeleton className="h-10 rounded-lg" />
              </div>
            )}

            {nextVisits !== null && nextVisits.length === 0 && (
              <p className="text-sm text-muted-foreground">No upcoming appointments yet.</p>
            )}

            {(nextVisits?.length ?? 0) > 0 && (
              <ul className="flex flex-col gap-2">
                {nextVisits!.slice(0, 4).map((a) => (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2"
                  >
                    <span className="font-medium">{a.patient_name}</span>
                    <span className="text-sm text-muted-foreground">{formatDateTime(a.scheduled_for)}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap gap-2">
              <Link to={routes.appointments} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                <CalendarDays className="size-4" aria-hidden="true" />
                Book & manage appointments
              </Link>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Retention notice */}
      <Card className="mt-6">
        <CardContent className="flex items-start gap-3 pt-6">
          <TimerReset className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">
            Each assessment has a fixed lifetime, counted from the moment it is created. For a booked visit the
            window is <strong className="text-foreground">6 hours</strong>; for an unbooked assessment it is 24 hours.
            After that, the conversation, its messages, and any report are permanently deleted and become
            inaccessible immediately at the deadline. You can also delete an assessment yourself at any time.
          </p>
        </CardContent>
      </Card>

      {/* Conversations */}
      <div className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Your assessments</h2>
          {!loading && !error && (
            <Button variant="ghost" size="sm" onClick={() => void load()}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Refresh
            </Button>
          )}
        </div>

        {deleteError && (
          <Alert variant="destructive" className="mb-4" live>
            <AlertTitle>Could not delete the assessment</AlertTitle>
            <AlertDescription>{deleteError}</AlertDescription>
          </Alert>
        )}

        {loading && (
          <div className="grid gap-4 sm:grid-cols-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-36 rounded-xl" />
            ))}
          </div>
        )}

        {!loading && error && (
          <Alert variant="destructive" live>
            <AlertTitle>Could not load your assessments</AlertTitle>
            <AlertDescription className="flex items-center gap-3">
              <span>{error}</span>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                <RefreshCw className="size-4" aria-hidden="true" />
                Retry
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {!loading && !error && (items?.length ?? 0) === 0 && (
          <Card>
            <CardHeader className="text-center">
              <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Hourglass className="size-6" aria-hidden="true" />
              </span>
              <CardTitle>No assessments yet</CardTitle>
              <CardDescription>
                {needsSetup
                  ? 'When you start an assessment, it will appear here so you can delete or review it until it expires.'
                  : 'Assessments appear here once a patient starts one from their invite link. You can delete any of them below.'}
              </CardDescription>
            </CardHeader>
            {/* Individuals (no organisation yet) still need a way in — the
                ORGANISATION dashboard never offers starting an assessment. */}
            {needsSetup && (
              <CardContent className="flex justify-center">
                <Link to={routes.chatNew} className={buttonVariants()}>
                  <Plus className="size-4" aria-hidden="true" />
                  Start your first assessment
                </Link>
              </CardContent>
            )}
          </Card>
        )}

        {!loading && !error && (items?.length ?? 0) > 0 && (
          <ul className="grid gap-4 sm:grid-cols-2">
            {items!.map((c) => (
              <li key={c.id}>
                <Card className="h-full">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-base">Assessment</CardTitle>
                      {c.hasReport ? (
                        <Badge variant="success">
                          <FileText className="mr-1 size-3" aria-hidden="true" /> Report ready
                        </Badge>
                      ) : (
                        <Badge variant="muted">In progress</Badge>
                      )}
                    </div>
                    <CardDescription>Started {formatDateTime(c.created_at)}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Hourglass className="size-3.5 text-primary" aria-hidden="true" />
                      Expires in {formatRemaining(c.expires_at)}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {c.hasReport && (
                        <Link to={routes.report(c.id)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                          <FileText className="size-4" aria-hidden="true" />
                          View report
                        </Link>
                      )}
                      <button
                        type="button"
                        className={buttonVariants({
                          variant: deletingId === c.id ? 'destructive' : 'outline',
                          size: 'sm',
                        })}
                        onClick={() => void onDelete(c)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        {deletingId === c.id ? 'Click again to confirm' : 'Delete assessment'}
                      </button>
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
