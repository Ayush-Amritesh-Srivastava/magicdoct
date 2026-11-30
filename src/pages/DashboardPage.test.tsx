import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import DashboardPage from './DashboardPage'

const mockUseAuth = vi.fn()
const mockUsePractice = vi.fn()
const mockFetchDashboardConversations = vi.fn()
const mockDeleteConversation = vi.fn()
const mockFetchAccountDoctors = vi.fn()
const mockListAppointments = vi.fn()

vi.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => mockUseAuth(),
}))
vi.mock('@/features/practice/PracticeProvider', () => ({
  usePractice: () => mockUsePractice(),
}))
vi.mock('@/features/conversations/conversationApi', () => ({
  fetchDashboardConversations: (...args: unknown[]) => mockFetchDashboardConversations(...args),
  deleteConversation: (...args: unknown[]) => mockDeleteConversation(...args),
}))
vi.mock('@/features/doctors/doctorsApi', () => ({
  fetchAccountDoctors: (...args: unknown[]) => mockFetchAccountDoctors(...args),
}))
vi.mock('@/features/appointments/appointmentsApi', () => ({
  listAppointments: (...args: unknown[]) => mockListAppointments(...args),
}))

const futureIso = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()

function makeConversation(id: string, minutesFromNow = 60, hasReport = false) {
  return {
    id,
    user_id: 'u1',
    created_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    expires_at: futureIso(minutesFromNow),
    last_activity_at: new Date().toISOString(),
    status: 'active',
    current_stage: 'interview',
    assessment_state: {},
    appointment_id: null,
    expired: false,
    hasReport,
  }
}

const practice = {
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
}

function renderDashboard() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <DashboardPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseAuth.mockReturnValue({
    user: { id: 'u1', email: 'org@example.com' },
    session: { access_token: 'token' },
    configured: true,
  })
  mockUsePractice.mockReturnValue({ practice, loading: false })
  mockFetchDashboardConversations.mockResolvedValue([])
  mockFetchAccountDoctors.mockResolvedValue([
    {
      id: 'd1',
      name: 'Dr. A. Sharma',
      doctorId: 'DOC-A7K2M9',
      password: 'ab12cd34',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'd2',
      name: 'Dr. B. Rao',
      doctorId: 'DOC-B2N4TP',
      password: 'zz12yy34',
      createdAt: '2026-01-02T00:00:00.000Z',
    },
  ])
  mockListAppointments.mockResolvedValue({ appointments: [], emailConfigured: false })
})

describe('DashboardPage — organisation view', () => {
  it('shows the doctor login card with each doctor’s id and password', async () => {
    renderDashboard()

    await waitFor(() => expect(screen.getByText('Dr. A. Sharma')).toBeInTheDocument())
    expect(screen.getByText('Dr. B. Rao')).toBeInTheDocument()
    expect(screen.getByText('DOC-A7K2M9')).toBeInTheDocument()
    expect(screen.getByText('ab12cd34')).toBeInTheDocument()
    expect(screen.getByText('DOC-B2N4TP')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Doctor sign in/i })).toHaveAttribute('href', '/doctor/login')
  })

  it('offers no way to start or continue an assessment', async () => {
    renderDashboard()

    await waitFor(() => expect(screen.getByText('Dr. A. Sharma')).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: /Start new assessment/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Continue/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Review/i })).not.toBeInTheDocument()
    // The org's empty state never nudges them into an assessment either.
    expect(screen.queryByRole('link', { name: /Start your first assessment/i })).not.toBeInTheDocument()
    expect(screen.getByText(/invite link/i)).toBeInTheDocument()
  })

  it('deletes an assessment only after the second confirming click', async () => {
    mockFetchDashboardConversations.mockResolvedValue([makeConversation('c-1')])
    mockDeleteConversation.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderDashboard()

    const button = await screen.findByRole('button', { name: /Delete assessment/i })
    await user.click(button)
    // First click only arms the confirm.
    expect(mockDeleteConversation).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Click again to confirm/i })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Click again to confirm/i }))
    await waitFor(() => expect(mockDeleteConversation).toHaveBeenCalledWith('c-1'))
    await waitFor(() => expect(screen.queryByText('Assessment')).not.toBeInTheDocument())
  })

  it('lists upcoming appointments nearest first', async () => {
    // Server returns newest-first; the dashboard must re-order to nearest.
    mockListAppointments.mockResolvedValue({
      appointments: [
        { id: 'a-far', patient_name: 'Far Patient', scheduled_for: futureIso(48 * 60) },
        { id: 'a-near', patient_name: 'Near Patient', scheduled_for: futureIso(60) },
      ],
      emailConfigured: false,
    })
    mockFetchDashboardConversations.mockResolvedValue([makeConversation('c-1')])
    renderDashboard()

    await screen.findByText('Near Patient')
    const far = screen.getByText('Far Patient')
    const near = screen.getByText('Near Patient')
    // The nearer visit renders above the farther one (far follows near).
    expect(near.compareDocumentPosition(far) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('link', { name: /Book & manage appointments/i })).toHaveAttribute('href', '/appointments')
  })

  it('keeps the start-assessment link for accounts with no practice yet', async () => {
    mockUsePractice.mockReturnValue({ practice: null, loading: false })
    renderDashboard()

    expect(await screen.findByRole('link', { name: /Set up your practice/i })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Start your first assessment/i })).toHaveAttribute(
      'href',
      '/chat?new=1',
    )
  })
})
