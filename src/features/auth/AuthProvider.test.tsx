import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { AuthProvider } from './AuthProvider'
import { RequireAuth } from './RequireAuth'
import { routes } from '@/lib/routes'

/**
 * Auth tests using a MOCKED Supabase client — no network, no real project.
 * They verify the app's own auth logic: session restoration, redirect when
 * signed out, and waiting for the session before deciding.
 *
 * The mock is injected via the '@/lib/supabase' module so the real
 * getSupabase()/isSupabaseConfigured are never called.
 */

const mockGetSession = vi.fn()
const mockOnAuthStateChange = vi.fn()
const mockSignOut = vi.fn()

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
      signOut: mockSignOut,
    },
  }),
}))

function Probe() {
  return (
    <AuthProvider>
      <RequireAuth>
        <div data-testid="protected-content">Secret area</div>
      </RequireAuth>
    </AuthProvider>
  )
}

function renderWithRoute(initialPath = routes.dashboard) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path={routes.dashboard} element={<Probe />} />
        <Route path={routes.signIn} element={<div data-testid="signin-page">Sign-in page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  // Default: no listener churn; tests override getSession resolution.
  mockOnAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } })
})

describe('RequireAuth route protection', () => {
  it('redirects to sign-in when there is no session', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } })
    renderWithRoute()

    // While loading, protected content should NOT be shown.
    expect(screen.queryByTestId('protected-content')).not.toBeInTheDocument()

    await waitFor(() => expect(screen.getByTestId('signin-page')).toBeInTheDocument())
    expect(screen.queryByTestId('protected-content')).not.toBeInTheDocument()
  })

  it('renders protected content when a session exists', async () => {
    const session = { user: { id: 'user-1', email: 'a@b.com' } }
    mockGetSession.mockResolvedValue({ data: { session } })
    renderWithRoute()

    await waitFor(() => expect(screen.getByTestId('protected-content')).toBeInTheDocument())
  })

  it('does not redirect while the initial session is still resolving', async () => {
    // getSession never resolves within this test → loading stays true.
    mockGetSession.mockReturnValue(new Promise(() => {}))
    renderWithRoute()

    // Still loading: neither the protected content nor the sign-in redirect.
    expect(screen.queryByTestId('protected-content')).not.toBeInTheDocument()
    expect(screen.queryByTestId('signin-page')).not.toBeInTheDocument()
  })

  it('restores the session from getSession on mount (refresh scenario)', async () => {
    const session = { user: { id: 'user-9', email: 'refresh@x.com' } }
    mockGetSession.mockResolvedValue({ data: { session } })
    renderWithRoute()

    await waitFor(() => expect(mockGetSession).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('protected-content')).toBeInTheDocument())
  })
})
