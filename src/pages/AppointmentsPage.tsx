import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { CalendarDays, Check, Copy, Eye, FileText, Trash2 } from 'lucide-react'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { useAuth } from '@/features/auth/AuthProvider'
import { usePractice } from '@/features/practice/PracticeProvider'
import { fetchDoctors } from '@/features/practice/practiceApi'
import {
  createAppointment,
  deleteAppointment,
  inviteUrl,
  listAppointments,
  previewInvite,
  type AppointmentInput,
  type DevEmailPreview,
} from '@/features/appointments/appointmentsApi'
import type { Appointment, Doctor } from '@/lib/database.types'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Spinner } from '@/components/ui/spinner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/** Same surface as `Input`, so the native select matches the form. */
const selectClassName =
  'flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50'

/**
 * Book a visit, mint the invite code, and email the patient their
 * assessment link.
 *
 * This is account metadata, not health data: who was booked and when.
 * The assessment itself: for a booked visit it is retained for 6 hours after
 * the visit (24 hours for unbooked assessments), then removed.
 */
const bookingSchema = z.object({
  patientName: z.string().trim().min(1, 'Enter the patient name.').max(120),
  patientEmail: z
    .string()
    .trim()
    .min(1, 'Enter the patient email.')
    .email('Enter a valid email address.')
    .max(254),
  scheduledFor: z
    .string()
    .min(1, 'Pick a date and time.')
    .refine((v) => !Number.isNaN(Date.parse(v)), 'Pick a valid date and time.'),
  reason: z.string().trim().max(500, 'Keep the reason to 500 characters.'),
  /** The doctor the patient is seeing; '' means "no selection". */
  doctorId: z.string().trim(),
})

type BookingForm = z.infer<typeof bookingSchema>

function defaultValues(): BookingForm {
  return { patientName: '', patientEmail: '', scheduledFor: '', reason: '', doctorId: '' }
}

/** Visit time in the practice's own zone, falling back to the browser's. */
function formatVisit(iso: string, timeZone?: string): string {
  const date = new Date(iso)
  try {
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

export default function AppointmentsPage() {
  const { session, user } = useAuth()
  const { practice } = usePractice()
  const token = session?.access_token ?? ''

  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // The organisation's doctors — the booking form's doctor selector.
  const [doctors, setDoctors] = useState<Doctor[]>([])

  const [values, setValues] = useState<BookingForm>(defaultValues)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof BookingForm, string>>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [previewingId, setPreviewingId] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedPreviewSubject, setCopiedPreviewSubject] = useState<string | null>(null)
  const [previews, setPreviews] = useState<Record<string, DevEmailPreview>>({})
  /** Two-step cancel: holds the id that is armed for removal. */
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState<string | null>(null)
  /** 'soonest' = nearest visit first (default); 'latest' = most recently booked first. */
  const [order, setOrder] = useState<'soonest' | 'latest'>('soonest')

  const timeZone = practice?.timezone

  const load = useCallback(async () => {
    if (!token) return
    setLoading(true)
    setLoadError(null)
    try {
      const res = await listAppointments(token)
      setAppointments(res.appointments)
    } catch (e) {
      setLoadError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    void load()
  }, [load])

  // Load the organisation's doctors for the booking form. A missing
  // migration 0007 resolves to [] — booking still works without one.
  useEffect(() => {
    if (!user?.id) return
    let cancelled = false
    void fetchDoctors(user.id)
      .then((rows) => {
        if (!cancelled) setDoctors(rows)
      })
      .catch(() => {
        /* degrade to "no doctor selection" rather than blocking booking */
      })
    return () => {
      cancelled = true
    }
  }, [user?.id])

  // Preselect the primary (first) doctor once the list arrives.
  useEffect(() => {
    if (doctors.length > 0 && !values.doctorId) {
      setValues((prev) => ({ ...prev, doctorId: doctors[0].id }))
    }
  }, [doctors, values.doctorId])

  function set(key: keyof BookingForm, value: string) {
    setValues((prev) => ({ ...prev, [key]: value }))
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev))
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitError(null)
    setSubmitSuccess(null)

    const parsed = bookingSchema.safeParse(values)
    if (!parsed.success) {
      const errs: Partial<Record<keyof BookingForm, string>> = {}
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '') as keyof BookingForm
        if (key && !errs[key]) errs[key] = issue.message
      }
      setFieldErrors(errs)
      return
    }

    setFieldErrors({})
    setSubmitting(true)
    try {
      const input: AppointmentInput = {
        patientName: parsed.data.patientName,
        patientEmail: parsed.data.patientEmail,
        scheduledFor: new Date(parsed.data.scheduledFor).toISOString(),
        ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
        ...(parsed.data.doctorId ? { doctorId: parsed.data.doctorId } : {}),
      }
      const booked = await createAppointment(input, token)
      setAppointments((prev) => [booked.appointment, ...prev])
      setValues(defaultValues())
      setSubmitSuccess(`Appointment booked for ${booked.appointment.patient_name}.`)
    } catch (e) {
      setSubmitError(getErrorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  async function onPreview(appointment: Appointment) {
    setPreviewError(null)
    setPreviewingId(appointment.id)
    try {
      const res = await previewInvite(appointment.id, token)
      setPreviews((prev) => ({ ...prev, [appointment.id]: res.preview }))
    } catch (e) {
      setPreviewError(getErrorMessage(e))
    } finally {
      setPreviewingId(null)
    }
  }

  async function onCopy(appointment: Appointment) {
    try {
      await navigator.clipboard.writeText(inviteUrl(appointment.invite_token))
      setCopiedId(appointment.id)
      window.setTimeout(() => setCopiedId(null), 2000)
    } catch {
      setPreviewError('Could not copy the link — select it and copy manually.')
    }
  }

  async function onCopyPreview(preview: DevEmailPreview) {
    try {
      await navigator.clipboard.writeText(`${preview.subject}\n\n${preview.text}`)
      setCopiedPreviewSubject(preview.subject)
      window.setTimeout(() => setCopiedPreviewSubject(null), 2000)
    } catch {
      setPreviewError('Could not copy the email — select the text and copy manually.')
    }
  }

  const sorted = useMemo(() => {
    const rows = [...appointments]
    // Default reads the way the doctor's schedule does: nearest visit first.
    return order === 'soonest'
      ? rows.sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for))
      : rows.sort((a, b) => b.scheduled_for.localeCompare(a.scheduled_for))
  }, [appointments, order])

  /** Two-step confirm: first click arms the row, the second cancels it. */
  async function onCancel(appointment: Appointment) {
    if (cancellingId !== appointment.id) {
      setCancellingId(appointment.id)
      setCancelError(null)
      return
    }
    setCancelError(null)
    try {
      await deleteAppointment(appointment.id, token)
      setAppointments((prev) => prev.filter((a) => a.id !== appointment.id))
      setPreviews((prev) => {
        const { [appointment.id]: _gone, ...rest } = prev
        return rest
      })
    } catch (e) {
      setCancelError(getErrorMessage(e))
    } finally {
      setCancellingId(null)
    }
  }

  /**
   * The booked doctor's display name, falling back to the practice's
   * primary doctor — the same fallback the invite email uses (pre-0007
   * bookings, a deleted doctor, or a missing migration).
   */
  function doctorLabel(a: Appointment): string | null {
    return (
      (a.doctor_id ? doctors.find((d) => d.id === a.doctor_id)?.name : undefined) ??
      practice?.doctor_name ??
      null
    )
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Appointments</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Book a visit, then preview the assessment email the patient would receive. Nothing is
          sent automatically — copy the link or the email and share it yourself.
        </p>
      </header>

      <Card className="mb-8">
        <CardHeader>
          <CardTitle className="text-lg">Book an appointment</CardTitle>
          <CardDescription>
            The patient&apos;s email is where the assessment link goes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {submitError && (
            <Alert variant="destructive" live className="mb-5">
              <AlertTitle>Could not book the appointment</AlertTitle>
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          {submitSuccess && (
            <Alert variant="success" live className="mb-5">
              <AlertTitle>Appointment booked</AlertTitle>
              <AlertDescription>
                {submitSuccess} Use “Preview only” or “Copy link” below to share the assessment.
              </AlertDescription>
            </Alert>
          )}

          <form onSubmit={(e) => void onSubmit(e)} noValidate className="grid gap-4 sm:grid-cols-2">
            <Field id="patientName" label="Patient name" error={fieldErrors.patientName}>
              <Input
                id="patientName"
                name="patientName"
                value={values.patientName}
                onChange={(e) => set('patientName', e.target.value)}
                autoComplete="name"
                placeholder="Priya Nair"
                aria-invalid={Boolean(fieldErrors.patientName)}
                aria-describedby={fieldErrors.patientName ? 'patientName-error' : undefined}
              />
            </Field>

            <Field id="patientEmail" label="Patient email" error={fieldErrors.patientEmail}>
              <Input
                id="patientEmail"
                name="patientEmail"
                type="email"
                value={values.patientEmail}
                onChange={(e) => set('patientEmail', e.target.value)}
                autoComplete="email"
                placeholder="patient@example.com"
                aria-invalid={Boolean(fieldErrors.patientEmail)}
                aria-describedby={fieldErrors.patientEmail ? 'patientEmail-error' : undefined}
              />
            </Field>

            <Field
              id="scheduledFor"
              label="Date and time"
              error={fieldErrors.scheduledFor}
              hint={timeZone ? `Shown in ${timeZone}.` : undefined}
              className="sm:col-span-2"
            >
              <Input
                id="scheduledFor"
                name="scheduledFor"
                type="datetime-local"
                value={values.scheduledFor}
                onChange={(e) => set('scheduledFor', e.target.value)}
                aria-invalid={Boolean(fieldErrors.scheduledFor)}
                aria-describedby={fieldErrors.scheduledFor ? 'scheduledFor-error' : undefined}
              />
            </Field>

            {/* Doctor selector — only when the organisation has doctors
                (an un-migrated deployment has none and books without one). */}
            {doctors.length > 0 && (
              <Field
                id="doctorId"
                label="Doctor"
                error={fieldErrors.doctorId}
                hint="Who the patient is seeing at this visit."
                className="sm:col-span-2"
              >
                <select
                  id="doctorId"
                  name="doctorId"
                  value={values.doctorId}
                  onChange={(e) => set('doctorId', e.target.value)}
                  className={selectClassName}
                  aria-invalid={Boolean(fieldErrors.doctorId)}
                  aria-describedby={fieldErrors.doctorId ? 'doctorId-error' : undefined}
                >
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            <Field
              id="reason"
              label="Reason for visit"
              error={fieldErrors.reason}
              required={false}
              className="sm:col-span-2"
            >
              <Textarea
                id="reason"
                name="reason"
                value={values.reason}
                onChange={(e) => set('reason', e.target.value)}
                placeholder="Persistent cough for two weeks"
                rows={2}
              />
            </Field>

            <div className="sm:col-span-2">
              <Button type="submit" loading={submitting}>
                <CalendarDays className="size-4" aria-hidden="true" />
                Book appointment
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <h2 className="mb-3 text-lg font-semibold">Your appointments</h2>

      {previewError && (
        <Alert variant="destructive" live className="mb-4">
          <AlertTitle>Something went wrong</AlertTitle>
          <AlertDescription>{previewError}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <div className="flex min-h-[20vh] items-center justify-center">
          <Spinner label="Loading appointments" />
        </div>
      ) : loadError ? (
        <Alert variant="destructive" live>
          <AlertTitle>Could not load your appointments</AlertTitle>
          <AlertDescription className="flex items-center gap-3">
            <span>{loadError}</span>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : sorted.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No appointments yet. Book one above and its invite link appears here.
          </CardContent>
        </Card>
      ) : (
        <>
          {cancelError && (
            <Alert variant="destructive" className="mb-4" live>
              <AlertTitle>Could not cancel the appointment</AlertTitle>
              <AlertDescription>{cancelError}</AlertDescription>
            </Alert>
          )}

          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {sorted.length} appointment{sorted.length === 1 ? '' : 's'}
            </p>
            <Button variant="outline" size="sm" onClick={() => setOrder(order === 'soonest' ? 'latest' : 'soonest')}>
              <CalendarDays className="size-4" aria-hidden="true" />
              {order === 'soonest' ? 'Soonest first' : 'Latest booked first'}
            </Button>
          </div>

          <ul className="space-y-4">
          {sorted.map((a) => (
            <li key={a.id}>
              <Card>
                <CardContent className="pt-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{a.patient_name}</p>
                      <p className="text-sm text-muted-foreground">{a.patient_email}</p>
                      <p className="mt-1 text-sm">{formatVisit(a.scheduled_for, timeZone)}</p>
                      {doctorLabel(a) && (
                        <p className="mt-1 text-sm text-muted-foreground">With {doctorLabel(a)}</p>
                      )}
                      {a.reason && (
                        <p className="mt-1 text-sm text-muted-foreground">{a.reason}</p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void onPreview(a)}
                      loading={previewingId === a.id}
                      disabled={previewingId !== null}
                    >
                      <Eye className="size-4" aria-hidden="true" />
                      Preview only
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void onCopy(a)}>
                      {copiedId === a.id ? (
                        <Check className="size-4" aria-hidden="true" />
                      ) : (
                        <Copy className="size-4" aria-hidden="true" />
                      )}
                      {copiedId === a.id ? 'Copied' : 'Copy link'}
                    </Button>
                    {a.report && (
                      <Link to={routes.report(a.report.conversationId)} className={buttonVariants({ size: 'sm' })}>
                        <FileText className="size-4" aria-hidden="true" />
                        View report
                      </Link>
                    )}
                    <code className="max-w-full truncate rounded bg-muted px-2 py-1 text-xs text-muted-foreground">
                      {inviteUrl(a.invite_token)}
                    </code>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive"
                      onClick={() => void onCancel(a)}
                      aria-label={`Cancel appointment for ${a.patient_name}`}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      {cancellingId === a.id ? 'Confirm cancel?' : 'Cancel'}
                    </Button>
                  </div>

                  {previews[a.id] && (
                    <div className="mt-4 rounded-md border border-border bg-muted/40 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-muted-foreground">
                          Preview — the email the patient would receive
                        </p>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void onCopyPreview(previews[a.id])}
                        >
                          {copiedPreviewSubject === previews[a.id].subject ? (
                            <Check className="size-4" aria-hidden="true" />
                          ) : (
                            <Copy className="size-4" aria-hidden="true" />
                          )}
                          {copiedPreviewSubject === previews[a.id].subject ? 'Copied' : 'Copy email'}
                        </Button>
                      </div>
                      <p className="mt-2 text-sm font-medium">{previews[a.id].subject}</p>
                      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-xs text-muted-foreground">
                        {previews[a.id].text}
                      </pre>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
          </ul>
        </>
      )}

      <p className="mt-10 text-sm text-muted-foreground">
        Want this data in your own system?{' '}
        <Link to={routes.connect} className="font-medium text-primary underline-offset-4 hover:underline">
          Connect database
        </Link>{' '}
        has copy-paste snippets for PostgreSQL, MySQL, MongoDB and REST.
      </p>
    </div>
  )
}

function Field({
  id,
  label,
  error,
  hint,
  required = true,
  className,
  children,
}: {
  id: keyof BookingForm
  label: string
  error?: string
  hint?: string
  required?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={`flex flex-col gap-1.5 ${className ?? ''}`}>
      <Label htmlFor={id}>
        {label}
        {!required && <span className="text-muted-foreground"> (optional)</span>}
      </Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
