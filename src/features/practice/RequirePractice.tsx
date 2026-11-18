import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { Spinner } from '@/components/ui/spinner'
import { routes } from '@/lib/routes'
import { usePractice } from './PracticeProvider'

/**
 * Route guard for practice-scoped sections. The practice account is what
 * unlocks them, so until it exists the user is sent to the setup page —
 * which also surfaces a failed lookup with a retry, rather than silently
 * locking someone out of their own account.
 *
 * Client-side UX only; the server independently verifies auth on every
 * request, so this is never the security boundary.
 */
export function RequirePractice({ children }: { children: ReactNode }) {
  const { practice, loading, error } = usePractice()
  const location = useLocation()

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Spinner label="Checking your practice account" />
      </div>
    )
  }

  if (error || !practice) {
    return <Navigate to={routes.setup} replace state={{ from: location.pathname }} />
  }

  return <>{children}</>
}
