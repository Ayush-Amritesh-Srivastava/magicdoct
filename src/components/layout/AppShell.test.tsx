import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AppShell } from './AppShell'

const signOut = vi.fn()

vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { email: 'doctor@example.com' }, session: {}, signOut }),
}))

let practiceState: { practice: unknown; loading: boolean; error: string | null }

vi.mock('@/features/practice/PracticeProvider', () => ({
  usePractice: () => practiceState,
}))

function renderShell() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <AppShell>
        <p>page content</p>
      </AppShell>
    </MemoryRouter>,
  )
}

describe('AppShell sidebar', () => {
  it('locks the practice sections until a practice account exists', () => {
    practiceState = { practice: null, loading: false, error: null }
    renderShell()

    // Locked sections fall through to the setup page.
    expect(screen.getByRole('link', { name: /New assessment/ })).toHaveAttribute('href', '/setup')
    expect(screen.getByRole('link', { name: /Appointments/ })).toHaveAttribute('href', '/setup')
    expect(screen.getAllByText('Locked until your practice account is created').length).toBeGreaterThan(0)

    // Sections that do not need a practice stay open.
    expect(screen.getByRole('link', { name: /Dashboard/ })).toHaveAttribute('href', '/dashboard')
    expect(screen.getByRole('link', { name: /Privacy/ })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: /Account settings/ })).toHaveAttribute('href', '/settings')

    // The sidebar offers the way out of the locked state.
    expect(screen.getByRole('link', { name: /Set up your practice/ })).toHaveAttribute('href', '/setup')
    expect(screen.getByText(/Signed in as doctor@example\.com/)).toBeInTheDocument()
  })

  it('opens every section once the practice account exists', () => {
    practiceState = {
      practice: {
        id: 'p1',
        user_id: 'u1',
        name: 'Sunrise Clinic',
        doctor_name: 'Dr. A. Sharma',
        address_line1: '12 MG Road',
        address_line2: null,
        city: 'New Delhi',
        postal_code: '110017',
        country: 'India',
        phone: null,
        timezone: 'Asia/Kolkata',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
      loading: false,
      error: null,
    }
    renderShell()

    expect(screen.getByRole('link', { name: /New assessment/ })).toHaveAttribute('href', '/chat?new=1')
    expect(screen.getByRole('link', { name: /Appointments/ })).toHaveAttribute('href', '/appointments')
    expect(screen.queryByText('Locked until your practice account is created')).not.toBeInTheDocument()

    // The account block now identifies the practice instead of prompting.
    expect(screen.queryByRole('link', { name: /Set up your practice/ })).not.toBeInTheDocument()
    expect(screen.getByText('Sunrise Clinic')).toBeInTheDocument()
    expect(screen.getByText('Dr. A. Sharma')).toBeInTheDocument()
  })

  it('keeps the lock prompt hidden while the lookup is still running', () => {
    practiceState = { practice: null, loading: true, error: null }
    renderShell()

    expect(screen.queryByRole('link', { name: /Set up your practice/ })).not.toBeInTheDocument()
    // Sections stay locked — and point at setup — until the lookup settles.
    expect(screen.getByRole('link', { name: /New assessment/ })).toHaveAttribute('href', '/setup')
  })
})
