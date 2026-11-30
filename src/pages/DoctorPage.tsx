import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CalendarDays, Check, ClipboardCopy, LogOut, RefreshCw, Search, Stethoscope } from 'lucide-react'
import {
  clearDoctorSession,
  fetchDoctorAppointments,
  fetchDoctorMe,
  loadDoctorSession,
  type DoctorAppointment,
  type DoctorSession,
} from '@/features/doctors/doctorsApi'
import { inviteUrl } from '@/features/appointments/appointmentsApi'
import { Logo } from '@/components/brand/Logo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatDateTime } from '@/lib/expiry'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'

type Filter = 'upcoming' | 'today' | 'past'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'today', label: 'Today' },
  { key: 'past', label: 'Past' },
]

/**
 * The doctor's own view — no sidebar, no organisation settings: sign in and
 * see the practice's bookings, NEAREST visit first (the API returns
 * upcoming ascending, then past ones most recent first).
 *
 * Useful bits on top of the raw list: a patient search, an Upcoming/Today/
 * Past filter, visits grouped under day headings, and a copy-invite-link
 * action so a doctor can hand the patient their assessment link in person.
 * Read-only — the organisation still owns booking and cancellations.
 */
export default function DoctorPage() {
  const navigate = useNavigate()
  const [session, setSession] = useState<DoctorSession | null>(() => loadDoctorSession())
  const [appointments, setAppointments] = useState<DoctorAppointment[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('upcoming')
  const [query, setQuery] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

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

  async function onCopyLink(a: DoctorAppointment) {
    if (!a.invite_token) return
    try {
      await navigator.clipboard.writeText(inviteUrl(a.invite_token))
      setCopiedId(a.id)
      window.setTimeout(() => setCopiedId((cur) => (cur === a.id ? null : cur)), 2000)
    } catch {
      // Clipboard blocked — nothing else to fall back to silently.
    }
  }

  const all = useMemo(() => appointments ?? [], [appointments])
  const todayCount = all.filter((a) => a.upcoming && isToday(a.scheduled_for)).length

  /** Search first, then the Upcoming/Today/Past slice — order never changes. */
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return all.filter((a) => {
      if (filter === 'upcoming' && !a.upcoming) return false
      if (filter === 'past' && a.upcoming) return false
      if (filter === 'today' && !(a.upcoming && isToday(a.scheduled_for))) return false
      if (!needle) return true
      return [a.patient_name, a.patient_email, a.reason ?? '']
        .join(' ')
        .toLowerCase()
        .includes(needle)
    })
  }, [all, filter, query])

  /** Day headings — "Today"/"Tomorrow" first, then the date. */
  const groups = useMemo(() => groupByDay(visible), [visible])

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link to={routes.home} aria-label="MagicDoct home">
          <Logo size="md" />
        </Link>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={onSignOut}>
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <Stethoscope className="size-5 text-primary" aria-hidden="true" />
            {session?.name ?? 'Doctor'}
          </CardTitle>
          <CardDescription>
            {session?.practiceName ? `${session.practiceName} — ` : ''}
            {all.length > 0
              ? `${all.filter((a) => a.upcoming).length} upcoming · ${todayCount} today · nearest first`
              : 'your appointments, nearest first.'}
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
          {/* Controls */}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1 rounded-lg border bg-muted/40 p-1">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  aria-pressed={filter === f.key}
                  className={
                    'rounded-md px-3 py-1.5 text-sm font-medium transition-colors ' +
                    (filter === f.key
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground')
                  }
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="relative sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search patient or reason"
                aria-label="Search appointments"
                className="pl-9"
              />
            </div>
          </div>

          {/* Results */}
          {visible.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">
              {query.trim()
                ? 'No appointments match your search.'
                : filter === 'today'
                  ? 'No appointments today.'
                  : filter === 'past'
                    ? 'No past appointments yet.'
                    : 'No upcoming appointments yet.'}
            </p>
          ) : (
            <div className="mt-6 flex flex-col gap-6">
              {groups.map((group) => (
                <section key={group.key}>
                  <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                    <CalendarDays className="size-4 text-primary" aria-hidden="true" />
                    {group.label}
                    <span className="ml-auto font-normal normal-case tracking-normal">
                      {group.items.length}
                    </span>
                  </h2>
                  <ul className="flex flex-col gap-3">
                    {group.items.map((a) => (
                      <li key={a.id}>
                        <AppointmentRow appointment={a} copied={copiedId === a.id} onCopyLink={() => void onCopyLink(a)} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function AppointmentRow({
  appointment: a,
  copied,
  onCopyLink,
}: {
  appointment: DoctorAppointment
  copied: boolean
  onCopyLink: () => void
}) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="font-medium">{a.patient_name}</p>
          <p className="truncate text-sm text-muted-foreground">{a.patient_email}</p>
          <p className="mt-1 text-sm text-muted-foreground">{formatDateTime(a.scheduled_for)}</p>
          {a.reason && <p className="mt-1 text-sm text-muted-foreground">{a.reason}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge variant="muted">With {a.doctorName}</Badge>
          {a.report ? (
            <Badge variant="success">Report ready</Badge>
          ) : a.upcoming ? (
            <Badge variant="muted">Upcoming</Badge>
          ) : null}
          {a.invite_token && (
            <Button type="button" variant="outline" size="sm" onClick={onCopyLink} aria-label={`Copy invite link for ${a.patient_name}`}>
              {copied ? (
                <Check className="size-4 text-primary" aria-hidden="true" />
              ) : (
                <ClipboardCopy className="size-4" aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

/* ---- Day grouping helpers ---------------------------------------------- */

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function isToday(iso: string): boolean {
  const d = new Date(iso)
  const now = new Date()
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
}

interface DayGroup {
  key: string
  label: string
  items: DoctorAppointment[]
}

/** Group an already-ordered schedule under day headings (order preserved). */
function groupByDay(rows: DoctorAppointment[]): DayGroup[] {
  const now = new Date()
  const today = startOfDay(now)
  const tomorrow = today + 86_400_000
  const groups: DayGroup[] = []
  const index = new Map<string, DayGroup>()

  for (const row of rows) {
    const date = new Date(row.scheduled_for)
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
    let group = index.get(key)
    if (!group) {
      const dayStart = startOfDay(date)
      const label =
        dayStart === today
          ? 'Today'
          : dayStart === tomorrow
            ? 'Tomorrow'
            : date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
      group = { key, label, items: [] }
      index.set(key, group)
      groups.push(group)
    }
    group.items.push(row)
  }
  return groups
}
