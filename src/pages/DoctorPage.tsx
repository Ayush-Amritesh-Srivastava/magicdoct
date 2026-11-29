import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CalendarDays, LogOut, Stethoscope } from 'lucide-react'
import {
  clearDoctorSession,
  fetchDoctorAppointments,
  fetchDoctorMe,
  loadDoctorSession,
  type DoctorAppointment,
  type DoctorSession,
} from '@/features/doctors/doctorsApi'
import { Logo } from '@/components/brand/Logo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatDateTime } from '@/lib/expiry'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'

/**
 * The doctor's own view — no sidebar, no organisation settings: sign in and
 * see the practice's bookings, NEAREST visit first (upcoming ascending,
 * then past ones most recent first). Read-only: the organisation still owns
 * booking, and reports stay behind the owner's sign-in.
 */
export default function DoctorPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState<DoctorSession | null>(() => loadDoctorSession())
  const [appointments, setAppointments] = useState<DoctorAppointment[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!loadDoctorSession()) {
      navigate(routes.doctorLogin, { replace: true })
      return
    }
    setError(null)
    setLoading(true)
    try {
      // Confirms the token is still good (and that this doctor still exists).
      const me = await fetchDoctorMe()
      setSession(me)
      setAppointments(await fetchDoctorAppointments())
    } catch (e) {
      if (e instanceof Error && 'status' in e && (e as { status?: number }).status === 401) {
        // Expired or revoked → back to the sign-in form.
        clearDoctorSession()
        navigate(routes.doctorLogin, { replace: true })
        return
      }
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [navigate])

  useEffect(() => {
    void load()
  }, [load])

  function onSignOut() {
    clearDoctorSession()
    navigate(routes.doctorLogin, { replace: true })
  }

  const upcoming = (appointments ?? []).filter((a) => a.upcoming)
  const past = (appointments ?? []).filter((a) => !a.upcoming)

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link to={routes.home} aria-label="MagicDoct home">
          <Logo size="md" />
        </Link>
        <Button variant="outline" size="sm" onClick={onSignOut}>
          <LogOut className="size-4" aria-hidden="true" />
          Sign out
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <Stethoscope className="size-5 text-primary" aria-hidden="true" />
            {session?.name ?? 'Doctor'}
          </CardTitle>
          <CardDescription>
            {session?.practiceName ? `${session.practiceName} — ` : ''}your appointments, nearest first.
          </CardDescription>
        </CardHeader>
      </Card>

      {error && (
        <Alert variant="destructive" className="mt-4" live>
          <AlertTitle>Could not load your appointments</AlertTitle>
          <AlertDescription className="flex items-center gap-3">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {loading && (
        <div className="mt-4 flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
      )}

      {!loading && !error && (
        <>
          <section className="mt-6">
            <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
              <CalendarDays className="size-5 text-primary" aria-hidden="true" />
              Upcoming appointments
            </h2>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">No upcoming appointments yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {upcoming.map((a) => (
                  <li key={a.id}>
                    <AppointmentRow appointment={a} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="mt-8">
            <h2 className="mb-3 text-lg font-semibold">Past appointments</h2>
            {past.length === 0 ? (
              <p className="text-sm text-muted-foreground">No past appointments yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {past.map((a) => (
                  <li key={a.id}>
                    <AppointmentRow appointment={a} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function AppointmentRow({ appointment }: { appointment: DoctorAppointment }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium">{appointment.patient_name}</p>
          <p className="text-sm text-muted-foreground">{formatDateTime(appointment.scheduled_for)}</p>
          {appointment.reason && <p className="mt-1 text-sm text-muted-foreground">{appointment.reason}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge variant="muted">With {appointment.doctorName}</Badge>
          {appointment.report ? (
            <Badge variant="success">Report ready</Badge>
          ) : appointment.upcoming ? (
            <Badge variant="muted">Upcoming</Badge>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
