import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import SignInPage from './SignInPage'

const mockSignInWithPassword = vi.fn()
const mockResetPasswordForEmail = vi.fn()

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      signInWithPassword: mockSignInWithPassword,
      resetPasswordForEmail: mockResetPasswordForEmail,
    },
  }),
}))

function renderSignIn() {
  return render(
    <MemoryRouter>
      <SignInPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SignInPage', () => {
  it('renders email and password fields', () => {
    renderSignIn()
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^password/i)).toBeInTheDocument()
  })

  it('shows a friendly error for invalid credentials', async () => {
    const user = userEvent.setup()
    mockSignInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: 'Invalid login credentials' },
    })
    renderSignIn()

    await user.type(screen.getByLabelText(/email/i), 'a@b.com')
    await user.type(screen.getByLabelText(/^password/i), 'wrongpass')
    await user.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() =>
      expect(screen.getByText(/did not match an account/i)).toBeInTheDocument(),
    )
  })

  it('reports a clear message when Supabase is not configured', async () => {
    // Flip the mock to "not configured".
    vi.resetModules()
    vi.doMock('@/lib/supabase', () => ({
      isSupabaseConfigured: false,
      getSupabase: () => {
        throw new Error('not configured')
      },
    }))
    const { default: FreshSignIn } = await import('./SignInPage')
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <FreshSignIn />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: /sign in/i }))
    await waitFor(() => expect(screen.getByText(/not configured/i)).toBeInTheDocument())

    vi.doUnmock('@/lib/supabase')
  })

  it('requests a password reset only after an email is entered', async () => {
    const user = userEvent.setup()
    mockResetPasswordForEmail.mockResolvedValue({ error: null })
    renderSignIn()

    // No email yet → error prompting for email, no reset call.
    await user.click(screen.getByRole('button', { name: /forgot password/i }))
    await waitFor(() => expect(screen.getByText(/enter your email/i)).toBeInTheDocument())
    expect(mockResetPasswordForEmail).not.toHaveBeenCalled()

    // With email → neutral confirmation, reset called once.
    await user.type(screen.getByLabelText(/email/i), 'a@b.com')
    await user.click(screen.getByRole('button', { name: /forgot password/i }))
    await waitFor(() => expect(mockResetPasswordForEmail).toHaveBeenCalledTimes(1))
    // Neutral message does not reveal whether the email exists.
    await waitFor(() => expect(screen.getByText(/if an account exists/i)).toBeInTheDocument())
  })
})
