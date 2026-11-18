import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthLayout } from '@/features/auth/AuthLayout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'

export default function SignInPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? routes.dashboard

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)

    if (!isSupabaseConfigured) {
      setError('Sign-in is not available yet: Supabase is not configured on this server. See the README.')
      return
    }

    setLoading(true)
    try {
      const supabase = getSupabase()
      const { data, error: err } = await supabase.auth.signInWithPassword({ email, password })
      if (err) {
        // Friendlier messages for the common cases.
        if (err.message.toLowerCase().includes('invalid login')) {
          setError('That email and password combination did not match an account.')
        } else if (err.message.toLowerCase().includes('email not confirmed')) {
          setError('Please confirm your email address first, then sign in.')
        } else {
          setError(getErrorMessage(err))
        }
        return
      }
      if (data.session) navigate(from, { replace: true })
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  async function onForgotPassword() {
    setError(null)
    setNotice(null)
    if (!email) {
      setError('Enter your email above first, then request a reset link.')
      return
    }
    try {
      const supabase = getSupabase()
      const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
        // Land directly on the set-password form, not a protected route.
        redirectTo: `${window.location.origin}${routes.resetPassword}`,
      })
      // Always show a neutral message to avoid leaking which emails exist.
      if (err) setError(getErrorMessage(err))
      else setNotice('If an account exists for that email, a password reset link has been sent.')
    } catch (e) {
      setError(getErrorMessage(e))
    }
  }

  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to continue your assessment."
      error={error}
      footer={
        <>
          Don&apos;t have an account?{' '}
          <Link
            className="font-medium text-primary underline-offset-4 hover:underline"
            to={routes.signUp}
            state={{ from }}
          >
            Sign up
          </Link>
        </>
      }
    >
      {notice && <p className="rounded-md bg-success/10 p-3 text-sm text-foreground">{notice}</p>}

      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <button
              type="button"
              onClick={onForgotPassword}
              className="text-xs font-medium text-primary underline-offset-4 hover:underline"
            >
              Forgot password?
            </button>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <Button type="submit" className="w-full" loading={loading}>
          Sign in
        </Button>
      </form>
    </AuthLayout>
  )
}
