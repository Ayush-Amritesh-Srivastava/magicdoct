import { describe, it, expect, vi, afterEach } from 'vitest'
import type { Appointment } from '@/lib/database.types'
import {
  createAppointment,
  fetchInvite,
  inviteUrl,
  listAppointments,
  previewInvite,
  type AppointmentInput,
} from './appointmentsApi'

const appointment: Appointment = {
  id: '9f1c0d5e-0000-4000-8000-000000000001',
  practice_id: '9f1c0d5e-0000-4000-8000-000000000002',
  user_id: 'user-1',
  doctor_id: null,
  patient_name: 'Priya Nair',
  patient_email: 'priya@example.com',
  scheduled_for: '2026-11-07T10:00:00.000Z',
  reason: 'Persistent cough for two weeks',
  invite_token: 'abcdefghijklmnopqrstuvwxyz012345',
  invite_status: 'pending',
  invite_sent_at: null,
  invite_error: null,
  created_at: '2026-11-01T00:00:00.000Z',
  updated_at: '2026-11-01T00:00:00.000Z',
}

const input: AppointmentInput = {
  patientName: 'Priya Nair',
  patientEmail: 'priya@example.com',
  scheduledFor: '2026-11-07T10:00:00.000Z',
  reason: 'Persistent cough for two weeks',
}

/** Wire `fetch` to a JSON success carrying `payload`. */
function stubFetch(payload: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 201,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
    },
    json: async () => payload,
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function call(mock: ReturnType<typeof stubFetch>, index = 0): [string, RequestInit] {
  return mock.mock.calls[index] as unknown as [string, RequestInit]
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('createAppointment', () => {
  it('POSTs the booking with the bearer token and the form body', async () => {
    const fetchMock = stubFetch({ appointment, inviteUrl: 'x', emailConfigured: false })

    await expect(createAppointment(input, 'token-123')).resolves.toMatchObject({ appointment })

    const [url, init] = call(fetchMock)
    expect(url.endsWith('/api/appointments')).toBe(true)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-123')
    expect(JSON.parse(String(init.body))).toEqual(input)
  })
})

describe('listAppointments', () => {
  it('GETs the practice’s bookings', async () => {
    const fetchMock = stubFetch({ appointments: [appointment], emailConfigured: true })

    const res = await listAppointments('token-123')
    expect(res.appointments).toHaveLength(1)
    expect(res.emailConfigured).toBe(true)

    const [url, init] = call(fetchMock)
    expect(url.endsWith('/api/appointments')).toBe(true)
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-123')
  })
})

describe('previewInvite', () => {
  it('POSTs to the appointment’s preview endpoint', async () => {
    const fetchMock = stubFetch({
      preview: {
        to: 'priya@example.com',
        subject: 'Your assessment link from Sunrise Clinic',
        text: 'Hi Priya',
        html: '<p>Hi Priya</p>',
      },
      inviteUrl: 'https://app.example.com/invite/abc',
      emailConfigured: false,
    })

    const res = await previewInvite(appointment.id, 'token-123')
    expect(res.preview.subject).toBe('Your assessment link from Sunrise Clinic')

    const [url, init] = call(fetchMock)
    expect(url.endsWith(`/api/appointments/${appointment.id}/preview`)).toBe(true)
    expect(init.method).toBe('POST')
  })
})

describe('fetchInvite', () => {
  it('is reachable without a session — the patient has no account yet', async () => {
    const fetchMock = stubFetch({
      invite: {
        patientName: 'Priya Nair',
        scheduledFor: '2026-11-07T10:00:00.000Z',
        reason: null,
        practiceName: 'Sunrise Clinic',
        doctorName: 'Dr. A. Sharma',
        timeZone: 'Asia/Kolkata',
      },
    })

    const invite = await fetchInvite(appointment.invite_token)
    expect(invite.practiceName).toBe('Sunrise Clinic')

    const [url, init] = call(fetchMock)
    expect(url).toContain('/api/invites/')
    // No empty `Bearer ` header — some proxies reject it outright.
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('percent-encodes the token so odd characters cannot break out of the path', async () => {
    const fetchMock = stubFetch({ invite: {} })
    await fetchInvite('../secrets').catch(() => undefined)
    const [url] = call(fetchMock)
    expect(url).toContain(encodeURIComponent('../secrets'))
    expect(url).not.toContain('../secrets')
  })
})

describe('inviteUrl', () => {
  it('builds the link from the app’s own origin, so any port works', () => {
    expect(inviteUrl('abc123')).toBe(`${window.location.origin}/invite/abc123`)
  })
})
