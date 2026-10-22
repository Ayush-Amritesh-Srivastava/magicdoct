import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { getSupabase } from '@/lib/supabase'
import { apiFetch, ApiError } from '@/lib/api'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

const CONFIRM_PHRASE = 'DELETE'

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
