import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import AuthCallbackPage from './AuthCallbackPage'

type AuthListener = (event: string, session: unknown) => void

const listeners: AuthListener[] = []
const mockGetSession = vi.fn()
const mockExchange = vi.fn()
const mockUnsubscribe = vi.fn()

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      getSession: mockGetSession,
      exchangeCodeForSession: mockExchange,
      onAuthStateChange: (cb: AuthListener) => {
        listeners.push(cb)
        return { data: { subscription: { unsubscribe: mockUnsubscribe } } }
      },
    },
  }),
}))

function renderCallback() {
  return render(
    <MemoryRouter initialEntries={['/auth/callback']}>
      <Routes>
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route path="/dashboard" element={<div>dashboard reached</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  listeners.length = 0
  window.history.replaceState({}, '', '/')
})

describe('AuthCallbackPage', () => {
  it('shows a friendly message when Supabase redirects with an expired-link error', async () => {
    window.history.replaceState(
      {},
      '',
      '/auth/callback?error=access_denied&error_code=otp_expired&error_message=Link+has+expired',
    )
    renderCallback()

    await waitFor(() => expect(screen.getByText(/has expired/i)).toBeInTheDocument())
    // No session plumbing needed — the error came in the URL.
    expect(mockGetSession).not.toHaveBeenCalled()
    // Tokens are stripped from the address bar.
    expect(window.location.search).toBe('')
  })

  it('sends the user to the dashboard once a session appears', async () => {
    window.history.replaceState({}, '', '/auth/callback#access_token=tok&refresh_token=ref&type=signup')
    mockGetSession.mockResolvedValue({ data: { session: null } })
    renderCallback()

    await waitFor(() => expect(listeners.length).toBeGreaterThan(0))
    // Regression: tokens must stay in the URL until supabase-js consumes them
    // (child effects run before AuthProvider creates the client).
    expect(window.location.hash).toContain('access_token')
    act(() => {
      listeners[0]('SIGNED_IN', { user: { id: 'u1' } })
    })

    await waitFor(() => expect(screen.getByText(/dashboard reached/i)).toBeInTheDocument())
    expect(window.location.hash).toBe('')
  })

  it('falls back to a helpful error when no session can be established', async () => {
    window.history.replaceState({}, '', '/auth/callback')
    mockGetSession.mockResolvedValue({ data: { session: null } })
    renderCallback()

    await waitFor(() => expect(screen.getByText(/could not complete sign-in/i)).toBeInTheDocument(), {
      timeout: 4000,
    })
    expect(mockExchange).not.toHaveBeenCalled()
  })
})
