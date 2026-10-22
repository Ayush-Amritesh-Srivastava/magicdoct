import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase'

/**
 * Auth context — wraps Supabase Auth.
 *
 * - Restores the session on mount (persists across refresh/close).
 * - Listens for auth state changes (sign-in, sign-out, token refresh).
 * - Exposes loading state so routes can wait for the session to resolve
 *   before deciding to redirect (avoids flicker / wrong redirect).
 *
 * No passwords are handled here — Supabase Auth owns credentials.
 */
interface AuthContextValue {
  session: Session | null
  user: User | null
  relativePhone?: string
  relativeEmail?: string
  /** True while the initial session is being resolved. */
  loading: boolean
  configured: boolean
  signOut: () => Promise<void>
  updateRelativeContact: (contact: { relativePhone?: string; relativeEmail?: string }) => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false)
      return
    }
    const supabase = getSupabase()

    // Restore an existing session (browser refresh / reopen).
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      .finally(() => setLoading(false))

    // Stay in sync with sign-in / sign-out / token refresh.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession)
    })

    return () => sub.subscription.unsubscribe()
  }, [])

  const signOut = async () => {
    if (!isSupabaseConfigured) return
    await getSupabase().auth.signOut()
    setSession(null)
  }

  const updateRelativeContact = async (contact: { relativePhone?: string; relativeEmail?: string }) => {
    if (!isSupabaseConfigured) return
    const supabase = getSupabase()
    const { data, error } = await supabase.auth.updateUser({
      data: {
        relative_phone: contact.relativePhone ?? '',
        relative_email: contact.relativeEmail ?? '',
      },
    })
    if (error) throw error
    if (data.user) {
      setSession((prev) => (prev ? { ...prev, user: data.user } : prev))
    }
  }

  const user = session?.user ?? null
  const relativePhone = (user?.user_metadata?.relative_phone as string | undefined) ?? ''
  const relativeEmail = (user?.user_metadata?.relative_email as string | undefined) ?? ''

  const value: AuthContextValue = {
    session,
    user,
    relativePhone,
    relativeEmail,
    loading,
    configured: isSupabaseConfigured,
    signOut,
    updateRelativeContact,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
