import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/features/auth/AuthProvider'
import { Spinner } from '@/components/ui/spinner'
import { routes } from '@/lib/routes'

/**
 * Route guard. Client-side only for UX — the server independently verifies
 * auth, ownership, and expiry on every request, so this is never the
 * security boundary.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, configured } = useAuth()
  const location = useLocation()

  // Still resolving the stored session — don't redirect yet.
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner label="Checking your session" />
      </div>
    )
  }

  if (!configured) {
    return <Navigate to={routes.signIn} replace state={{ from: location.pathname, reason: 'not_configured' }} />
  }

  if (!session) {
    return <Navigate to={routes.signIn} replace state={{ from: location.pathname }} />
  }

  return <>{children}</>
}
