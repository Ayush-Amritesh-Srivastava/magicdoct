import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '@/lib/api'
import { getErrorMessage } from '@/lib/errors'
import { useAuth } from '@/features/auth/AuthProvider'
import type { Practice } from '@/lib/database.types'
import { createPractice, fetchPractice, type PracticeInput } from './practiceApi'

/**
 * Practice-account context.
 *
 * The practice (organisation) record is what unlocks the practice-scoped
 * sections of the sidebar, so it is fetched once for the whole app rather
 * than per page: every consumer sees the same value, and creating the
 * account here unlocks the shell immediately, with no refetch.
 *
 * The lookup is keyed by user id and guarded with a request counter so a
 * late response from a previous account can never overwrite the current one.
 */
interface PracticeContextValue {
  /** The signed-in user's practice, or null while it does not exist yet. */
  practice: Practice | null
  /** True until the lookup settles (including while auth is still resolving). */
  loading: boolean
  /** Safe, user-facing message when the lookup itself failed. */
  error: string | null
  /** Create the practice account; resolves with the unlocked record. */
  create: (input: PracticeInput) => Promise<Practice>
  /** Re-run the lookup (used by the error state's retry button). */
  refresh: () => Promise<void>
}

const PracticeContext = createContext<PracticeContextValue | undefined>(undefined)

export function PracticeProvider({ children }: { children: ReactNode }) {
  const { user, session, loading: authLoading } = useAuth()
  const userId = user?.id ?? null

  const [practice, setPractice] = useState<Practice | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Only the most recent lookup may write state.
  const requestIdRef = useRef(0)

  const load = useCallback(async (id: string | null) => {
    const requestId = ++requestIdRef.current

    if (!id) {
      setPractice(null)
      setError(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const found = await fetchPractice(id)
      if (requestId !== requestIdRef.current) return
      setPractice(found)
    } catch (e) {
      if (requestId !== requestIdRef.current) return
      setPractice(null)
      setError(getErrorMessage(e))
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    // Still resolving the stored session — keep the spinner, don't query yet.
    if (authLoading) return
    void load(userId)
  }, [authLoading, userId, load])

  const create = useCallback(
    async (input: PracticeInput) => {
      const token = session?.access_token
      if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.')

      const created = await createPractice(input, token)
      // Optimistically publish so every consumer unlocks at once.
      ++requestIdRef.current
      setPractice(created)
      setError(null)
      setLoading(false)
      return created
    },
    [session],
  )

  const refresh = useCallback(() => load(userId), [load, userId])

  const value = useMemo(
    () => ({ practice, loading, error, create, refresh }),
    [practice, loading, error, create, refresh],
  )

  return <PracticeContext.Provider value={value}>{children}</PracticeContext.Provider>
}

export function usePractice(): PracticeContextValue {
  const ctx = useContext(PracticeContext)
  if (!ctx) throw new Error('usePractice must be used within a PracticeProvider')
  return ctx
}
