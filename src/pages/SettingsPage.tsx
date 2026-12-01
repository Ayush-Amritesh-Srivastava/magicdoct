import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, CalendarClock, Check, ClipboardCopy, Download, Plus, Stethoscope, Trash2, X } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { usePractice } from '@/features/practice/PracticeProvider'
import {
  createAccountDoctor,
  deleteAccountDoctor,
  fetchAccountDoctors,
  updateDoctorAvailability,
  DAY_KEYS,
  DAY_LABELS,
  isValidSlot,
  type AccountDoctor,
  type DoctorAvailability,
  type DayKey,
} from '@/features/doctors/doctorsApi'
import { getSupabase } from '@/lib/supabase'
import { apiFetch, ApiError } from '@/lib/api'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

const CONFIRM_PHRASE = 'DELETE'

/**
 * Organisation doctors + their generated login credentials (migration 0007
 * rows, credentials in the `doctor-credentials` CSV bucket).
 *
 * Adding a doctor takes only a NAME: the backend generates the
 * `DOC-XXXXXX` id and the password and stores them in the CSV, and this card
 * reads them back so the admin can hand them to the doctor in person. Each
 * row can be copied to the clipboard and removed (removing revokes the
 * doctor's login immediately).
 */
function DoctorsCard() {
  const { practice, loading: practiceLoading } = usePractice()

  const [doctors, setDoctors] = useState<AccountDoctor[] | null>(null)
  const [newName, setNewName] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  /** The doctor whose availability editor is open (one at a time). */
  const [editingId, setEditingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setDoctors(await fetchAccountDoctors())
    } catch (e) {
      setLoadError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (practice) void load()
    else if (!practiceLoading) setLoading(false)
  }, [practice, practiceLoading, load])

  async function onAdd(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setNameError(null)

    const name = newName.trim()
    if (!name) {
      setNameError('Enter the doctor name.')
      return
    }
    if (name.length > 120) {
      setNameError('Keep the name to 120 characters.')
      return
    }

    setAdding(true)
    try {
      const created = await createAccountDoctor(name)
      setDoctors((prev) => [...(prev ?? []), created])
      setNewName('')
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setAdding(false)
    }
  }

  /** Two-step confirm: first click arms, second click removes the doctor. */
  async function onRemove(doctor: AccountDoctor) {
    if (removingId !== doctor.id) {
      setRemovingId(doctor.id)
      setError(null)
      return
    }
    setError(null)
    try {
      await deleteAccountDoctor(doctor.id)
      setDoctors((prev) => (prev ?? []).filter((d) => d.id !== doctor.id))
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setRemovingId(null)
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

  /**
   * Download the credentials as CSV for handover/printing — the same shape
   * the server stores, minus internals the org never sees (practice/row ids).
   */
  function onExportCsv() {
    if (!doctors?.length) return
    const escape = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const rows = [
      ['doctor_id', 'name', 'password', 'created_at'],
      ...doctors.map((d) => [d.doctorId ?? '', d.name, d.password ?? '', d.createdAt]),
    ]
    const csv = `${rows.map((r) => r.map(escape).join(',')).join('\n')}\n`
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `doctor-credentials-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Stethoscope className="size-4 text-primary" aria-hidden="true" />
          Organisation doctors
        </CardTitle>
        <CardDescription>
          Add a doctor by name — a login id (<span className="font-mono">DOC-XXXXXX</span>) and password are generated
          automatically and shown here. Give them to the doctor, who signs in at{' '}
          <Link to={routes.doctorLogin} className="text-primary underline-offset-4 hover:underline">
            Doctor sign in
          </Link>
          . Pick one while booking an appointment (up to 50).
        </CardDescription>
      </CardHeader>
      <CardContent>
        {practiceLoading || loading ? (
          <Spinner label="Loading doctors" />
        ) : !practice ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">
              Create your organisation profile first — that is where the doctor list starts.
            </p>
            <Link to={routes.setup} className={buttonVariants({ size: 'sm' })}>
              Set up your organisation profile
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {loadError && (
              <Alert variant="destructive" live>
                <AlertTitle>Could not load your doctors</AlertTitle>
                <AlertDescription className="flex items-center gap-3">
                  <span>{loadError}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
                    Retry
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {error && (
              <Alert variant="destructive" live>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {(doctors?.length ?? 0) > 0 && (
              <>
                <div className="flex justify-end">
                  <Button type="button" variant="ghost" size="sm" onClick={onExportCsv}>
                    <Download className="size-4" aria-hidden="true" />
                    Download credentials CSV
                  </Button>
                </div>
                <ul className="flex flex-col gap-2">
                {doctors!.map((d) => (
                  <li key={d.id} className="rounded-lg border bg-muted/40 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{d.name}</span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditingId(editingId === d.id ? null : d.id)}
                          aria-expanded={editingId === d.id}
                          aria-label={`Working days and time slots for ${d.name}`}
                        >
                          <CalendarClock className="size-4" aria-hidden="true" />
                          Availability
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void onRemove(d)}
                          aria-label={`Remove ${d.name}`}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                          {removingId === d.id ? 'Confirm remove?' : 'Remove'}
                        </Button>
                      </div>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-muted-foreground">ID</span>
                      <code className="rounded bg-background px-2 py-1 font-mono">{d.doctorId ?? '—'}</code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void onCopy(d.doctorId ?? '', `id-${d.id}`)}
                        aria-label={`Copy id for ${d.name}`}
                      >
                        {copiedId === `id-${d.id}` ? (
                          <Check className="size-4 text-primary" aria-hidden="true" />
                        ) : (
                          <ClipboardCopy className="size-4" aria-hidden="true" />
                        )}
                        Copy
                      </Button>
                      <span className="ml-2 text-muted-foreground">Password</span>
                      <code className="rounded bg-background px-2 py-1 font-mono">{d.password ?? '—'}</code>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void onCopy(d.password ?? '', `pw-${d.id}`)}
                        aria-label={`Copy password for ${d.name}`}
                      >
                        {copiedId === `pw-${d.id}` ? (
                          <Check className="size-4 text-primary" aria-hidden="true" />
                        ) : (
                          <ClipboardCopy className="size-4" aria-hidden="true" />
                        )}
                        Copy
                      </Button>
                    </div>

                    {/* What patients can book with this doctor — the same
                        days/slots the booking form offers, editable from the
                        Availability button above. */}
                    <p className="mt-1 text-sm text-muted-foreground">
                      {availabilitySummary(d.availability)}
                    </p>

                    {editingId === d.id && (
                      <AvailabilityEditor
                        doctor={d}
                        onClose={() => setEditingId(null)}
                        onSaved={(availability) =>
                          setDoctors((prev) =>
                            (prev ?? []).map((row) => (row.id === d.id ? { ...row, availability } : row)),
                          )
                        }
                      />
                    )}
                  </li>
                ))}
              </ul>
              </>
            )}

            {doctors?.length === 0 && (
              <p className="text-sm text-muted-foreground">No doctors yet — add your first one below.</p>
            )}

            <form onSubmit={(e) => void onAdd(e)} noValidate className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1">
                <Label htmlFor="settings-add-doctor">Doctor name</Label>
                <Input
                  id="settings-add-doctor"
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value)
                    setNameError(null)
                  }}
                  autoComplete="off"
                  placeholder="Dr. A. Sharma"
                  className="mt-2"
                  aria-invalid={Boolean(nameError)}
                  aria-describedby={nameError ? 'settings-add-doctor-error' : undefined}
                />
                {nameError && (
                  <p id="settings-add-doctor-error" className="mt-1.5 text-xs text-destructive">
                    {nameError}
                  </p>
                )}
              </div>
              <Button type="submit" size="sm" loading={adding}>
                <Plus className="size-4" aria-hidden="true" />
                Add doctor
              </Button>
            </form>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * One line per doctor: the days and time slots patients can actually pick
 * while booking. It answers "is any availability configured?" straight from
 * the list — no need to open the editor — and the row's Availability button
 * is the edit path for it.
 */
function availabilitySummary(availability: DoctorAvailability | undefined): string {
  const days = DAY_KEYS.filter((day) => (availability?.[day]?.length ?? 0) > 0)
  if (!days.length) {
    return 'No working days or time slots yet — patients cannot pick a visit time.'
  }
  return days
    .map((day) => `${DAY_LABELS[day]}: ${(availability?.[day] ?? []).join(', ')}`)
    .join('  ·  ')
}

/**
 * Per-doctor schedule editor: toggle working DAYS, then add TIME SLOTS
 * (HH:mm) to each selected day. Saving sends the whole availability object
 * to `PUT /api/account/doctors/:id/availability`; the booking form then
 * only offers these slots for that weekday.
 *
 * Hand-rolled controls (pill buttons + native time input) — the UI kit has
 * no checkbox/select primitives.
 */
function AvailabilityEditor({
  doctor,
  onClose,
  onSaved,
}: {
  doctor: AccountDoctor
  onClose: () => void
  onSaved: (availability: DoctorAvailability) => void
}) {
  const [draft, setDraft] = useState<DoctorAvailability>(() => ({ ...doctor.availability }))
  const [pendingSlot, setPendingSlot] = useState<Partial<Record<DayKey, string>>>({})
  const [slotError, setSlotError] = useState<Partial<Record<DayKey, string>>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // A day is "working" when its KEY exists in the draft — even with no slots
  // yet (`{ mon: [] }`): that's exactly the state where the editor must show
  // the day's time input, or the first slot could never be added. Slots are
  // added one at a time, so `.length > 0` would hide the input for every new
  // day (caught by the first live save test).
  const activeDays = DAY_KEYS.filter((day) => draft[day] !== undefined)

  function toggleDay(day: DayKey) {
    setSaved(false)
    setSaveError(null)
    setDraft((prev) => {
      const next = { ...prev }
      // Key presence = working day (a day may be on with zero slots yet), so
      // test presence — `?.length` would make an empty day impossible to turn off.
      if (next[day] !== undefined) delete next[day]
      else next[day] = []
      return next
    })
  }

  function addSlot(day: DayKey) {
    const raw = (pendingSlot[day] ?? '').trim()
    setSaved(false)
    setSaveError(null)
    if (!raw) return
    if (!isValidSlot(raw)) {
      setSlotError((prev) => ({ ...prev, [day]: 'Use HH:mm, e.g. 09:30' }))
      return
    }
    setSlotError((prev) => ({ ...prev, [day]: undefined }))
    setDraft((prev) => {
      const existing = prev[day] ?? []
      if (existing.includes(raw)) return prev
      return { ...prev, [day]: [...existing, raw].sort() }
    })
    setPendingSlot((prev) => ({ ...prev, [day]: '' }))
  }

  function removeSlot(day: DayKey, slot: string) {
    setSaved(false)
    setSaveError(null)
    setDraft((prev) => {
      const next = { ...prev }
      const rest = (prev[day] ?? []).filter((s) => s !== slot)
      if (rest.length) next[day] = rest
      else delete next[day]
      return next
    })
  }

  async function onSave() {
    setSaving(true)
    setSaveError(null)
    try {
      const availability = await updateDoctorAvailability(doctor.id, draft)
      onSaved(availability)
      setSaved(true)
    } catch (e) {
      setSaveError(getErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-3 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Working days &amp; time slots</p>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label="Close availability editor">
          <X className="size-4" aria-hidden="true" />
          Close
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Patients can only book the days and time slots published here — appointments in one slot are
        seen in booking order (priority #1 first).
      </p>

      {/* Day pills — a day with slots is "working". */}
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Working days">
        {DAY_KEYS.map((day) => {
          const on = draft[day] !== undefined
          return (
            <button
              key={day}
              type="button"
              onClick={() => toggleDay(day)}
              aria-pressed={on}
              className={
                'rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ' +
                (on
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-input bg-card text-muted-foreground hover:text-foreground')
              }
            >
              {DAY_LABELS[day]}
            </button>
          )
        })}
      </div>

      {activeDays.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No days selected — this doctor has no bookable slots yet.
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {activeDays.map((day) => (
            <div key={day} className="rounded-md border bg-muted/40 p-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {DAY_LABELS[day]}
              </p>

              {(draft[day]?.length ?? 0) === 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">No slots yet — add one below.</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {draft[day]!.map((slot) => (
                    <span
                      key={slot}
                      className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-sm"
                    >
                      {slot}
                      <button
                        type="button"
                        onClick={() => removeSlot(day, slot)}
                        aria-label={`Remove ${slot} on ${DAY_LABELS[day]}`}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Input
                  type="time"
                  value={pendingSlot[day] ?? ''}
                  onChange={(e) => {
                    setPendingSlot((prev) => ({ ...prev, [day]: e.target.value }))
                    setSlotError((prev) => ({ ...prev, [day]: undefined }))
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addSlot(day)
                    }
                  }}
                  aria-label={`New time slot on ${DAY_LABELS[day]}`}
                  aria-invalid={Boolean(slotError[day])}
                  className="h-9 w-36"
                />
                <Button type="button" variant="outline" size="sm" onClick={() => addSlot(day)}>
                  <Plus className="size-4" aria-hidden="true" />
                  Add slot
                </Button>
                {slotError[day] && <span className="text-xs text-destructive">{slotError[day]}</span>}
              </div>
            </div>
          ))}
        </div>
      )}

      {saveError && (
        <Alert variant="destructive" live className="mt-3">
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      )}

      <div className="mt-3 flex items-center gap-2">
        <Button type="button" size="sm" onClick={() => void onSave()} loading={saving}>
          Save availability
        </Button>
        {saved && (
          <span className="inline-flex items-center gap-1 text-sm text-primary">
            <Check className="size-4" aria-hidden="true" />
            Saved
          </span>
        )}
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()

  const [confirmText, setConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canDelete = confirmText.trim().toUpperCase() === CONFIRM_PHRASE

  async function onDeleteAccount() {
    if (!canDelete || deleting) return
    setError(null)
    setDeleting(true)
    try {
      const token = (await getSupabase().auth.getSession()).data.session?.access_token
      if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.')
      await apiFetch<void>('/api/account', { method: 'DELETE', token })
      await signOut()
      navigate(routes.home, { replace: true })
    } catch (e) {
      setError(getErrorMessage(e))
      setDeleting(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Account settings</h1>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="text-base">Your account</CardTitle>
          <CardDescription>MagicDoct only stores your email and password (managed by the auth system).</CardDescription>
        </CardHeader>
        <CardContent>
          <Label htmlFor="email-display">Email</Label>
          <Input id="email-display" value={user?.email ?? ''} readOnly disabled className="mt-2" />
        </CardContent>
      </Card>

      <DoctorsCard />

      <Card className="mt-6 border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <AlertTriangle className="size-4" aria-hidden="true" /> Delete account
          </CardTitle>
          <CardDescription>
            This permanently deletes your account and every assessment, message, report, and stored PDF. This cannot be
            undone.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert variant="destructive">
            <AlertTitle>What gets removed</AlertTitle>
            <AlertDescription>
              Your login, all conversations and messages, all reports, and any downloaded PDFs stored on the server.
            </AlertDescription>
          </Alert>

          <div className="space-y-2">
            <Label htmlFor="confirm-delete">
              Type <span className="font-mono font-semibold">{CONFIRM_PHRASE}</span> to confirm
            </Label>
            <Input
              id="confirm-delete"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={CONFIRM_PHRASE}
              autoComplete="off"
            />
          </div>

          {error && (
            <Alert variant="destructive" live>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <Button variant="destructive" onClick={() => void onDeleteAccount()} disabled={!canDelete} loading={deleting}>
            <Trash2 className="size-4" aria-hidden="true" />
            Permanently delete my account
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
