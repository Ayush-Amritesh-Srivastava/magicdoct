import { useMemo, useState, type ReactNode } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { Lock, Plus, Stethoscope, X } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { usePractice } from '@/features/practice/PracticeProvider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/**
 * Organisation (practice) account creation.
 *
 * The form builds the organisation's PROFILE — name, address, contact —
 * plus its list of doctors (at least one, with an "Add doctor" control),
 * which is what the booking form's doctor selector reads from.
 *
 * Submitting creates the `practices` row and the `doctors` rows, publishes
 * the practice to the context, which unlocks the sidebar in place — so this
 * page redirects to the dashboard rather than reloading.
 *
 * These fields are account metadata, not health data: nothing entered here
 * is an assessment, and none of it expires — it lives as long as the account.
 */
const setupSchema = z.object({
  name: z.string().trim().min(1, 'Enter the organisation name.').max(120),
  doctors: z
    .array(z.string().trim().min(1, 'Enter the doctor name.').max(120))
    .min(1, 'Add at least one doctor.')
    .max(50, 'Keep the doctor list to 50 entries.'),
  addressLine1: z.string().trim().min(1, 'Enter the street address.').max(160),
  addressLine2: z.string().trim().max(160, 'Keep the address line 2 to 160 characters.'),
  city: z.string().trim().min(1, 'Enter the city.').max(80),
  postalCode: z.string().trim().min(1, 'Enter the postal code.').max(20),
  country: z.string().trim().min(1, 'Enter the country.').max(80),
  phone: z.string().trim().max(40, 'Keep the phone number to 40 characters.'),
  timezone: z.string().trim().min(1, 'Enter a timezone.').max(60),
})

type SetupForm = z.infer<typeof setupSchema>

function defaultValues(): SetupForm {
  return {
    name: '',
    doctors: [''],
    addressLine1: '',
    addressLine2: '',
    city: '',
    postalCode: '',
    country: '',
    phone: '',
    // The browser's own zone, so times are right without asking.
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  }
}

function Field({
  id,
  label,
  error,
  hint,
  required = true,
  children,
}: {
  id: keyof SetupForm
  label: string
  error?: string
  hint?: string
  required?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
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

export default function SetupPage() {
  const { practice, loading, error, create, refresh } = usePractice()
  const navigate = useNavigate()

  const [values, setValues] = useState<SetupForm>(defaultValues)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<string, string>>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const timezones = useMemo(() => {
    // Not in every lib/runtime — fall back to a manual input when absent.
    const intl = Intl as { supportedValuesOf?: (key: string) => string[] }
    const supported = intl.supportedValuesOf?.('timeZone')
    return supported ? [...supported].sort() : null
  }, [])

  // Already have an account — nothing to create.
  if (!loading && practice) return <Navigate to={routes.dashboard} replace />

  function set(key: keyof SetupForm, value: string) {
    setValues((prev) => ({ ...prev, [key]: value }))
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev))
  }

  function setDoctor(index: number, value: string) {
    setValues((prev) => ({ ...prev, doctors: prev.doctors.map((d, i) => (i === index ? value : d)) }))
    setFieldErrors((prev) =>
      prev[`doctors.${index}`] ? { ...prev, [`doctors.${index}`]: undefined } : prev,
    )
  }

  /** Append an empty doctor row — the "add doctor" affordance. */
  function addDoctor() {
    setValues((prev) => ({ ...prev, doctors: [...prev.doctors, ''] }))
  }

  /** Remove a doctor row; always keeps at least one row in the list. */
  function removeDoctor(index: number) {
    setValues((prev) => ({
      ...prev,
      doctors: prev.doctors.filter((_, i) => i !== index),
    }))
    setFieldErrors({})
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitError(null)

    const parsed = setupSchema.safeParse(values)
    if (!parsed.success) {
      const errs: Partial<Record<string, string>> = {}
      for (const issue of parsed.error.issues) {
        // Doctor-row issues carry an index: surface them under that row.
        const key =
          issue.path[0] === 'doctors' && issue.path.length > 1
            ? `doctors.${String(issue.path[1])}`
            : String(issue.path[0] ?? '')
        if (key && !errs[key]) errs[key] = issue.message
      }
      setFieldErrors(errs)
      return
    }

    setFieldErrors({})
    setSubmitting(true)
    try {
      // The form holds plain names; the API takes `{ name }` objects.
      await create({ ...parsed.data, doctors: parsed.data.doctors.map((name) => ({ name })) })
      navigate(routes.dashboard, { replace: true })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'conflict') {
        // Already created (another tab, or a retried request) — just unlock.
        await refresh()
        navigate(routes.dashboard, { replace: true })
        return
      }
      setSubmitError(getErrorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Spinner label="Checking your practice account" />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <Card>
        <CardHeader>
          <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-primary-light text-primary">
            <Stethoscope className="size-6" aria-hidden="true" />
          </span>
          <CardTitle className="text-2xl">Set up your organisation profile</CardTitle>
          <CardDescription>
            This is your organisation&apos;s account — its name, its doctors, and where it is. It is not a health
            record: nothing you enter here is an assessment, and none of it expires — it lives as long as your account does.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {error && (
            <Alert variant="destructive" live className="mb-6">
              <AlertTitle>Could not check your practice account</AlertTitle>
              <AlertDescription className="flex items-center gap-3">
                <span>{error}</span>
                <Button variant="outline" size="sm" onClick={() => void refresh()}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {submitError && (
            <Alert variant="destructive" live className="mb-6">
              <AlertTitle>Could not create your account</AlertTitle>
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          <form onSubmit={(e) => void onSubmit(e)} noValidate className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field id="name" label="Organisation name" error={fieldErrors.name}>
                <Input
                  id="name"
                  name="name"
                  value={values.name}
                  onChange={(e) => set('name', e.target.value)}
                  autoComplete="organization"
                  placeholder="Sunrise Clinic"
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? 'name-error' : undefined}
                />
              </Field>
            </div>

            {/* ---- Doctors: at least one, with an add/remove list ---- */}
            <div className="sm:col-span-2">
              <fieldset className="flex flex-col gap-3">
                <legend className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70">
                  Doctors
                </legend>
                <p className="text-xs text-muted-foreground">
                  The doctors patients can be booked with. The first doctor is your primary; you can add more now and
                  select one while booking.
                </p>

                {values.doctors.map((doctor, index) => (
                  <div key={index} className="flex items-start gap-2">
                    <div className="flex-1">
                      <Label htmlFor={`doctors.${index}`} className="sr-only">
                        Doctor {index + 1} name
                      </Label>
                      <Input
                        id={`doctors.${index}`}
                        name={`doctors.${index}`}
                        value={doctor}
                        onChange={(e) => setDoctor(index, e.target.value)}
                        autoComplete="name"
                        placeholder={index === 0 ? 'Dr. A. Sharma' : 'Dr. B. Rao'}
                        aria-invalid={Boolean(fieldErrors[`doctors.${index}`])}
                        aria-describedby={fieldErrors[`doctors.${index}`] ? `doctors.${index}-error` : undefined}
                      />
                      {fieldErrors[`doctors.${index}`] && (
                        <p id={`doctors.${index}-error`} className="mt-1.5 text-xs text-destructive">
                          {fieldErrors[`doctors.${index}`]}
                        </p>
                      )}
                    </div>
                    {/* Keep one row always — an empty list cannot be booked against. */}
                    {values.doctors.length > 1 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => removeDoctor(index)}
                        aria-label={`Remove doctor ${index + 1}`}
                        className="mt-0.5"
                      >
                        <X className="size-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ))}

                <div>
                  <Button type="button" variant="outline" size="sm" onClick={addDoctor}>
                    <Plus className="size-4" aria-hidden="true" />
                    Add doctor
                  </Button>
                </div>
              </fieldset>
            </div>

            <div className="sm:col-span-2">
              <Field id="addressLine1" label="Address" error={fieldErrors.addressLine1}>
                <Input
                  id="addressLine1"
                  name="addressLine1"
                  value={values.addressLine1}
                  onChange={(e) => set('addressLine1', e.target.value)}
                  autoComplete="address-line1"
                  placeholder="12 MG Road"
                  aria-invalid={Boolean(fieldErrors.addressLine1)}
                  aria-describedby={fieldErrors.addressLine1 ? 'addressLine1-error' : undefined}
                />
              </Field>
            </div>

            <div className="sm:col-span-2">
              <Field
                id="addressLine2"
                label="Address line 2"
                error={fieldErrors.addressLine2}
                required={false}
              >
                <Input
                  id="addressLine2"
                  name="addressLine2"
                  value={values.addressLine2}
                  onChange={(e) => set('addressLine2', e.target.value)}
                  autoComplete="address-line2"
                  placeholder="Suite / floor / landmark"
                />
              </Field>
            </div>

            <Field id="city" label="City" error={fieldErrors.city}>
              <Input
                id="city"
                name="city"
                value={values.city}
                onChange={(e) => set('city', e.target.value)}
                autoComplete="address-level2"
                aria-invalid={Boolean(fieldErrors.city)}
                aria-describedby={fieldErrors.city ? 'city-error' : undefined}
              />
            </Field>

            <Field id="postalCode" label="Postal code" error={fieldErrors.postalCode}>
              <Input
                id="postalCode"
                name="postalCode"
                value={values.postalCode}
                onChange={(e) => set('postalCode', e.target.value)}
                autoComplete="postal-code"
                aria-invalid={Boolean(fieldErrors.postalCode)}
                aria-describedby={fieldErrors.postalCode ? 'postalCode-error' : undefined}
              />
            </Field>

            <Field id="country" label="Country" error={fieldErrors.country}>
              <Input
                id="country"
                name="country"
                value={values.country}
                onChange={(e) => set('country', e.target.value)}
                autoComplete="country-name"
                aria-invalid={Boolean(fieldErrors.country)}
                aria-describedby={fieldErrors.country ? 'country-error' : undefined}
              />
            </Field>

            <Field id="phone" label="Phone" error={fieldErrors.phone} required={false}>
              <Input
                id="phone"
                name="phone"
                type="tel"
                value={values.phone}
                onChange={(e) => set('phone', e.target.value)}
                autoComplete="tel"
                placeholder="+91 98110 00000"
              />
            </Field>

            <div className="sm:col-span-2">
              <Field
                id="timezone"
                label="Timezone"
                error={fieldErrors.timezone}
                hint="Used to display times in your practice's local zone."
              >
                {timezones ? (
                  <select
                    id="timezone"
                    name="timezone"
                    value={values.timezone}
                    onChange={(e) => set('timezone', e.target.value)}
                    className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {!timezones.includes(values.timezone) && <option value={values.timezone}>{values.timezone}</option>}
                    {timezones.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id="timezone"
                    name="timezone"
                    value={values.timezone}
                    onChange={(e) => set('timezone', e.target.value)}
                  />
                )}
              </Field>
            </div>

            <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center">
              <Button type="submit" loading={submitting} className="sm:w-auto">
                <Lock className="size-4" aria-hidden="true" />
                Create organisation profile
              </Button>
              <p className="text-xs text-muted-foreground">
                This unlocks the organisation sections of the sidebar.
              </p>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
