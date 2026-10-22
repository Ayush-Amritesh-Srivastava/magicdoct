import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { AuthLayout } from '@/features/auth/AuthLayout'
import { Spinner } from '@/components/ui/spinner'
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase'
import { routes } from '@/lib/routes'

/** How long to wait for supabase-js to pick the tokens out of the URL itself. */
const SESSION_WAIT_MS = 2000
/** How long to wait for a session after exchanging a one-time `?code=`. */
const EXCHANGE_WAIT_MS = 3000

/**
 * Landing page for the email-confirmation link.
 *
 * Supabase verifies the token on its own domain and then redirects here with a
 * one-time token in the URL. This page:
 *   1. surfaces a friendly error if Supabase redirected with an error
 *      (expired / already-used link, redirect not allow-listed, ...),
 *   2. lets supabase-js consume the implicit-flow tokens in the URL hash,
 *   3. explicitly exchanges PKCE `?code=` links when needed,
 *   4. strips the one-time tokens from the address bar,
 *   5. sends the user into the app (or explains what went wrong).
 */
type UrlError = { message: string }

function readUrlError(search: URLSearchParams, hash: URLSearchParams): UrlError | null {
  const code = search.get('error_code') ?? hash.get('error_code')
  const detail =
    search.get('error_description') ??
    hash.get('error_description') ??
    search.get('error_message') ??
    hash.get('error_message')
  const err = search.get('error') ?? hash.get('error')
  if (!code && !err) return null

  const text = `${code ?? ''} ${err ?? ''} ${detail ?? ''}`.toLowerCase()
  if (text.includes('otp_expired') || text.includes('expired')) {
    return { message: 'This confirmation link has expired. Sign up again to receive a fresh one.' }
  }
  return {
    message:
      'We could not accept that confirmation link. It may have already been used — try signing in, or sign up again for a new link.',
  }
}

/**
 * Resolves once a session exists, or when `ms` elapses without one.
 * Used because supabase-js parses the URL hash asynchronously.
 */
function waitForSession(supabase: SupabaseClient, ms: number): Promise<Session | null> {
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: (() => void) | undefined

    const finish = (session: Session | null) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      unsubscribe?.()
      resolve(session)
    }

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) finish(session)
    })
    unsubscribe = data.subscription.unsubscribe
    // The listener can fire synchronously on subscribe — cover that case.
    if (settled) {
      unsubscribe()
      return
    }

    supabase.auth
      .getSession()
      .then(({ data }) => {
        // A null session means "not ready yet" (the URL tokens are still
        // being processed) — keep waiting for the event or the timeout.
        if (data.session) finish(data.session)
      })
      .catch(() => finish(null))

    timer = setTimeout(() => finish(null), ms)
  })
}

export default function AuthCallbackPage() {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  // One run handles the link. The ref survives React StrictMode's
  // cleanup+re-run, so the second effect pass never restarts the flow, and the
  // cancel flag is re-armed false on that pass so the in-flight run survives it
  // (but stays cancelled after a real unmount).
  const startedRef = useRef(false)
  const cancelledRef = useRef(false)

  useEffect(() => {
    if (startedRef.current) {
      cancelledRef.current = false
      return
    }
    startedRef.current = true

    async function run() {
      const href = window.location.href
      const search = new URLSearchParams(window.location.search)
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
      const hasCode = search.has('code')
      const urlError = readUrlError(search, hash)

      // IMPORTANT: do NOT clear the URL here. Child effects run before the
      // AuthProvider (parent) effect that creates the Supabase client, so the
      // tokens must stay in the URL until supabase-js has consumed them.
      // The URL is stripped at the terminal states below.
      if (urlError) {
        window.history.replaceState({}, '', routes.authCallback)
        if (!cancelledRef.current) setError(urlError.message)
        return
      }
      if (!isSupabaseConfigured) {
        if (!cancelledRef.current) {
          setError('Authentication is not configured on this server, so we cannot confirm your email. See the README.')
        }
        return
      }

      const supabase = getSupabase()
      try {
        // Implicit-flow links carry tokens in the URL hash; supabase-js reads
        // those itself (detectSessionInUrl), so we only wait for the session.
        let session = await waitForSession(supabase, SESSION_WAIT_MS)

        // PKCE-flow links carry a one-time ?code= that must be exchanged.
        if (!session && hasCode) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(href)
          if (!exchangeError) session = await waitForSession(supabase, EXCHANGE_WAIT_MS)
        }
        if (cancelledRef.current) return

        // Tokens consumed (or proven unusable) — safe to clean the URL now.
        window.history.replaceState({}, '', routes.authCallback)

        if (session) {
          navigate(routes.dashboard, { replace: true })
        } else {
          setError(
            'We could not complete sign-in from that link. It may have expired or already been used — sign in, or sign up again for a fresh link.',
          )
        }
      } catch {
        if (!cancelledRef.current) setError('Something went wrong while confirming your email. Please try again.')
      }
    }

    void run()
    return () => {
      cancelledRef.current = true
    }
  }, [navigate])

  if (error) {
    return (
      <AuthLayout
        title="Confirmation link problem"
        description="We could not verify that link."
        error={error}
        footer={
          <span className="space-x-4">
            <Link className="font-medium text-primary underline-offset-4 hover:underline" to={routes.signUp}>
              Sign up again
            </Link>
            <Link className="font-medium text-primary underline-offset-4 hover:underline" to={routes.signIn}>
              Go to sign in
            </Link>
          </span>
        }
      >
        <p className="text-center text-sm text-muted-foreground">
          Confirmation links expire for security. Sign up again and we&apos;ll send a brand-new one.
        </p>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="Confirming your email…"
      description="Hang tight while we finish setting up your account."
    >
      <div className="flex justify-center py-6">
        <Spinner label="Confirming your email" />
      </div>
    </AuthLayout>
  )
}
