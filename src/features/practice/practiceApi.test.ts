import { describe, it, expect, vi, afterEach } from 'vitest'
import { getSupabase } from '@/lib/supabase'
import type { Doctor, Practice } from '@/lib/database.types'
import { createPractice, fetchDoctors, fetchPractice, type PracticeInput } from './practiceApi'

vi.mock('@/lib/supabase', () => ({ getSupabase: vi.fn() }))

const practice: Practice = {
  id: '9f1c0d5e-0000-4000-8000-000000000001',
  user_id: 'user-1',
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

const doctors: Doctor[] = [
  {
    id: '9f1c0d5e-0000-4000-8000-000000000003',
    user_id: 'user-1',
    practice_id: '9f1c0d5e-0000-4000-8000-000000000001',
    name: 'Dr. A. Sharma',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
]

const input: PracticeInput = {
  name: 'Sunrise Clinic',
  doctors: [{ name: 'Dr. A. Sharma' }],
  addressLine1: '12 MG Road',
  city: 'New Delhi',
  postalCode: '110017',
  country: 'India',
  timezone: 'Asia/Kolkata',
}

/** Wire a Supabase `from().select().eq().maybeSingle()` chain to a result. */
function stubTable(data: unknown, error: unknown = null) {
  const chain: {
    select: ReturnType<typeof vi.fn>
    eq: ReturnType<typeof vi.fn>
    maybeSingle: () => Promise<{ data: unknown; error: unknown }>
  } = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: async () => ({ data, error }),
  }
  const from = vi.fn(() => chain)
  vi.mocked(getSupabase).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabase>)
  return { from, chain }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('fetchPractice', () => {
  it('returns the signed-in user’s practice', async () => {
    stubTable(practice)
    await expect(fetchPractice('user-1')).resolves.toEqual(practice)
  })

  it('returns null when no practice exists yet (the locked state, not an error)', async () => {
    stubTable(null)
    await expect(fetchPractice('user-1')).resolves.toBeNull()
  })

  it('scopes the read to the owner so RLS can never leak another practice', async () => {
    const { chain } = stubTable(practice)
    await fetchPractice('user-1')
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('throws when Supabase reports an error', async () => {
    stubTable(null, { message: 'permission denied', code: '42501' })
    await expect(fetchPractice('user-1')).rejects.toMatchObject({ code: '42501' })
  })
})

describe('fetchDoctors', () => {
  /** Wire a Supabase `from().select().eq().order()` chain to a result. */
  function stubDoctors(data: unknown, error: unknown = null) {
    const chain: {
      select: ReturnType<typeof vi.fn>
      eq: ReturnType<typeof vi.fn>
      order: () => Promise<{ data: unknown; error: unknown }>
    } = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: async () => ({ data, error }),
    }
    const from = vi.fn(() => chain)
    vi.mocked(getSupabase).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabase>)
    return { from, chain }
  }

  it('returns the practice’s doctors', async () => {
    stubDoctors(doctors)
    await expect(fetchDoctors('user-1')).resolves.toEqual(doctors)
  })

  it('scopes the read to the owner so RLS can never leak another practice', async () => {
    const { chain } = stubDoctors(doctors)
    await fetchDoctors('user-1')
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('returns [] when migration 0007 is missing — degrade, never throw', async () => {
    stubDoctors(null, { message: 'relation "doctors" does not exist', code: '42P01' })
    await expect(fetchDoctors('user-1')).resolves.toEqual([])
  })

  it('throws on any other failure', async () => {
    stubDoctors(null, { message: 'permission denied', code: '42501' })
    await expect(fetchDoctors('user-1')).rejects.toMatchObject({ code: '42501' })
  })
})

describe('createPractice', () => {
  it('POSTs to the backend with the bearer token and the form body', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 201,
      headers: {
        get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
      },
      json: async () => ({ practice }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createPractice(input, 'token-123')).resolves.toEqual(practice)

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    // API_BASE comes from VITE_API_BASE_URL (set for tests), so match the path.
    expect(url.endsWith('/api/account/practice')).toBe(true)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-123')
    expect(JSON.parse(String(init.body))).toEqual(input)
  })

  it('surfaces a safe error when the server rejects the request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 409,
        headers: {
          get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
        },
        json: async () => ({
          error: { code: 'conflict', message: 'An account already exists for this practice.' },
        }),
      })),
    )

    await expect(createPractice(input, 'token-123')).rejects.toMatchObject({
      status: 409,
      code: 'conflict',
    })
  })
})
