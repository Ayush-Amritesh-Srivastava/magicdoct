import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, Check, Plus, Trash2, X } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { usePractice } from '@/features/practice/PracticeProvider'
import { fetchDoctors, updateDoctors } from '@/features/practice/practiceApi'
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
 * Organisation doctors (migration 0007).
 *
 * The setup form only runs once — it redirects to the dashboard as soon as
 * the practice exists — so this card is where the doctor list is edited
 * afterwards: add rows, remove rows (always at least one, at most 50), save.
 * The write goes through the backend, which re-verifies the JWT, checks the
 * practice belongs to this user, and re-points `practices.doctor_name` at the
 * first entry so the invite-email fallback follows the list.
 */
function DoctorsCard() {
  const { practice, loading: practiceLoading, refresh } = usePractice()
  const { user } = useAuth()

  const [doctors, setDoctors] = useState<string[]>([''])
  const [rowErrors, setRowErrors] = useState<Partial<Record<number, string>>>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // Load the current list once the user (and thus the practice) is known.
  useEffect(() => {
    if (!user) return
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    fetchDoctors(user.id)
      .then((rows) => {
        if (!cancelled) setDoctors(rows.length ? rows.map((d) => d.name) : [''])
      })
      .catch((e) => {
        if (!cancelled) setLoadError(getErrorMessage(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [user])

  function setDoctor(index: number, value: string) {
    setDoctors((prev) => prev.map((d, i) => (i === index ? value : d)))
    setRowErrors((prev) => (prev[index] ? { ...prev, [index]: undefined } : prev))
    setSaved(false)
  }

  function addDoctor() {
    setDoctors((prev) => [...prev, ''])
    setSaved(false)
  }

  /** Remove a row; always keeps at least one — an empty list cannot be booked against. */
  function removeDoctor(index: number) {
    setDoctors((prev) => prev.filter((_, i) => i !== index))
    setRowErrors({})
    setSaved(false)
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault()
    setSaveError(null)
    setSaved(false)

    const names = doctors.map((d) => d.trim())
    const errs: Record<number, string> = {}
    names.forEach((name, i) => {
      if (!name) errs[i] = 'Enter the doctor name.'
      else if (name.length > 120) errs[i] = 'Keep the name to 120 characters.'
    })
    if (Object.keys(errs).length) {
      setRowErrors(errs)
      return
    }

    setRowErrors({})
    setSaving(true)
    try {
      const token = (await getSupabase().auth.getSession()).data.session?.access_token
      if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.')
      await updateDoctors(
        names.map((name) => ({ name })),
        token,
      )
      // The first name is the practice's primary — refresh the sidebar block.
      await refresh()
      setSaved(true)
    } catch (e) {
      setSaveError(getErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="text-base">Organisation doctors</CardTitle>
        <CardDescription>
          The doctors patients can be booked with. The first is your primary doctor; add up to 50 and pick one while
          booking an appointment.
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
          <form onSubmit={(e) => void onSave(e)} noValidate className="flex flex-col gap-3">
            {loadError && (
              <Alert variant="destructive" live>
                <AlertTitle>Could not load your doctors</AlertTitle>
                <AlertDescription className="flex items-center gap-3">
                  <span>{loadError}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
                    Retry
                  </Button>
                </AlertDescription>
              </Alert>
            )}

            {saveError && (
              <Alert variant="destructive" live>
                <AlertTitle>Could not save your doctors</AlertTitle>
                <AlertDescription>{saveError}</AlertDescription>
              </Alert>
            )}

            {doctors.map((doctor, index) => (
              <div key={index} className="flex items-start gap-2">
                <div className="flex-1">
                  <Label htmlFor={`settings-doctors.${index}`} className="sr-only">
                    Doctor {index + 1} name
                  </Label>
                  <Input
                    id={`settings-doctors.${index}`}
                    value={doctor}
                    onChange={(e) => setDoctor(index, e.target.value)}
                    autoComplete="name"
                    placeholder={index === 0 ? 'Dr. A. Sharma' : 'Dr. B. Rao'}
                    aria-invalid={Boolean(rowErrors[index])}
                    aria-describedby={rowErrors[index] ? `settings-doctors.${index}-error` : undefined}
                  />
                  {rowErrors[index] && (
                    <p id={`settings-doctors.${index}-error`} className="mt-1.5 text-xs text-destructive">
                      {rowErrors[index]}
                    </p>
                  )}
                </div>
                {doctors.length > 1 && (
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

            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" size="sm" onClick={addDoctor}>
                <Plus className="size-4" aria-hidden="true" />
                Add doctor
              </Button>
              <Button type="submit" size="sm" loading={saving}>
                Save doctors
              </Button>
              {saved && (
                <span className="flex items-center gap-1.5 text-sm text-success">
                  <Check className="size-4" aria-hidden="true" />
                  Saved
                </span>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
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
