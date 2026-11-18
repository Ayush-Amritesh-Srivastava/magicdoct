import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthLayout } from '@/features/auth/AuthLayout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase'
import { routes } from '@/lib/routes'

// Deliberately minimal: email + password only. No name, phone, or other PII.
const MIN_PASSWORD_LENGTH = 8

/**
 * Map Supabase auth errors to specific, user-safe messages.
 * Anything unknown falls back to a generic message (never leaks internals).
 */
function mapSignUpError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('already registered') || m.includes('already exists')) {
    return 'An account with this email already exists. Try signing in instead.'
  }
  if (m.includes('password') && m.includes('at least')) {
    return 'Password does not meet the minimum length required by the auth service.'
  }
  if (m.includes('valid password')) {
    return 'Please choose a stronger password.'
  }
  if (m.includes('rate limit') || m.includes('send rate')) {
    return 'Too many attempts in a short time. Please wait a few minutes and try again.'
  }
  if (m.includes('signups not allowed') || m.includes('sign-ups not allowed')) {
    return 'Sign-ups are currently disabled on this server. Please contact the administrator.'
  }
  if (m.includes('invalid') && m.includes('email')) {
    return 'That email address does not look valid. Please check it and try again.'
  }
  if (m.includes('api key') || m.includes('apikey')) {
    return 'The server authentication configuration is invalid. Check the README setup steps.'
  }
  return 'Something went wrong creating your account. Please try again.'
}

export default function SignUpPage() {
  const navigate = useNavigate()
  // Sent by an invite link so the assessment is not lost after sign-up.
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? routes.dashboard
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [needsConfirmation, setNeedsConfirmation] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    if (!isSupabaseConfigured) {
      setError('Sign-up is not available yet: Supabase is not configured on this server. See the README.')
      return
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
      return
    }

    setLoading(true)
    try {
      const supabase = getSupabase()
      const { data, error: err } = await supabase.auth.signUp({
        email,
        password,
        options: {
          // Explicit destination for the confirmation link. Without this,
          // Supabase falls back to its Site URL (default: localhost:3000),
          // which 404s or fails to connect. The same URL must be listed under
          // Authentication → URL Configuration → Redirect URLs in the dashboard.
          emailRedirectTo: `${window.location.origin}${routes.authCallback}`,
        },
      })
      if (err) {
        setError(mapSignUpError(err.message))
        return
      }
      // If email confirmation is enabled, there is no session yet.
      if (data.session) {
        navigate(from, { replace: true })
      } else {
        setNeedsConfirmation(true)
      }
    } catch (e) {
      // Network-level failure (offline, server unreachable).
      setError('Could not reach the authentication service. Check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }

  if (needsConfirmation) {
    return (
      <AuthLayout
        title="Check your email"
        description="We sent you a confirmation link. Click it to activate your account, then sign in."
        footer={
          <Link
            className="font-medium text-primary underline-offset-4 hover:underline"
            to={routes.signIn}
            state={{ from }}
          >
            Go to sign in
          </Link>
        }
      >
        <p className="text-center text-sm text-muted-foreground">
          The link expires shortly for security. If it does not arrive, check your spam folder or try signing up again.
        </p>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="Create your account"
      description="Only an email and password are required — nothing else."
      error={error}
      footer={
        <>
          Already have an account?{' '}
          <Link
            className="font-medium text-primary underline-offset-4 hover:underline"
            to={routes.signIn}
            state={{ from }}
          >
            Sign in
          </Link>
        </>
      }
    >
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
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
          />
        </div>
        <Button type="submit" className="w-full" loading={loading}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  )
}
