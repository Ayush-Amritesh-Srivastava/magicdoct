import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  searchNearbyPlaces,
  approximateLocationFromIp,
  geocodeArea,
  nearbyProvider,
  NearbySearchError,
} from './nearbyApi'

const ORIGIN = { lat: 28.6315, lon: 77.2167 }
const PARAMS = {
  origin: ORIGIN,
  radiusMeters: 5000,
  kinds: ['doctor', 'clinic'] as const,
  targets: [],
}

const DOCTOR_ELEMENT = {
  type: 'node',
  id: 1,
  lat: 28.632,
  lon: 77.217,
  tags: { amenity: 'doctors', name: 'Nearby Doctor' },
}

function okJson(elements: unknown[]) {
  return { ok: true, status: 200, json: async () => ({ elements }) } as unknown as Response
}

function okGeo(features: unknown[]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ type: 'FeatureCollection', features }),
  } as unknown as Response
}

const GEOAPIFY_FEATURE = {
  type: 'Feature',
  properties: {
    name: 'Nearby Doctor',
    place_id: '51f076abc',
    categories: ['healthcare', 'healthcare.clinic_or_praxis'],
    street: 'MG Road',
    housenumber: '12',
    address_line2: 'New Delhi 110017, India',
    formatted: 'Nearby Doctor, 12 MG Road, New Delhi 110017, India',
    datasource: { raw: { amenity: 'doctors', phone: '+91 98100 11111' } },
  },
  geometry: { type: 'Point', coordinates: [77.217, 28.632] },
}

/** Decode the Overpass query from the form-encoded request body. */
function sentQuery(init?: RequestInit): string {
  const body = typeof init?.body === 'string' ? init.body : ''
  return decodeURIComponent(body.replace(/^data=/, ''))
}

beforeEach(() => {
  // Deterministic provider: keyless unless a test opts in with a key,
  // regardless of what's in the developer's .env.
  vi.stubEnv('VITE_GEOAPIFY_KEY', '')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('searchNearbyPlaces', () => {
  it('returns ranked places from the first reachable instance', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okJson([DOCTOR_ELEMENT]))
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('https://overpass-api.de/api/interpreter')
    expect(places).toHaveLength(1)
    expect(places[0]?.name).toBe('Nearby Doctor')
  })

  it('fails over to the next instance when one is down or overloaded', async () => {
    const fetchMock = vi
      .fn()
      // instance 1: overloaded (504), instance 2: healthy
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(okJson([DOCTOR_ELEMENT]))
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })

    expect(places).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('https://lz4.overpass-api.de/api/interpreter')
  })

  it('retries at a much wider radius when the area has no listings', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okJson([])) // base radius: nothing mapped
      .mockResolvedValueOnce(okJson([DOCTOR_ELEMENT])) // widened radius: found
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Same instance both times; the second query asks for 15 km.
    expect(sentQuery(fetchMock.mock.calls[0][1])).toContain('(around:5000,')
    expect(sentQuery(fetchMock.mock.calls[1][1])).toContain('(around:15000,')
    expect(places).toHaveLength(1)
  })

  it('accepts a truly empty answer (still nothing at the wider radius)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okJson([]))
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })

    // Base + widened on one instance, then accepted as final.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(places).toEqual([])
  })

  it('throws a friendly NearbySearchError when every instance fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })).rejects.toThrow(
      NearbySearchError,
    )
    await expect(searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })).rejects.toThrow(
      /could not reach the openstreetmap/i,
    )
    // Four public instances are attempted before giving up.
    expect(fetchMock).toHaveBeenCalledTimes(8) // 4 instances × 2 test invocations
  })
})

describe('searchNearbyPlaces with a Geoapify key', () => {
  it('searches Geoapify first with categories, radius filter, and proximity bias', async () => {
    vi.stubEnv('VITE_GEOAPIFY_KEY', 'test-key')
    const fetchMock = vi.fn().mockResolvedValue(okGeo([GEOAPIFY_FEATURE]))
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor', 'clinic'] })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toContain('https://api.geoapify.com/v2/places?apiKey=test-key')
    expect(url).toContain('categories=healthcare.clinic_or_praxis,healthcare.dentist')
    expect(url).toContain('filter=circle:77.216700,28.631500,5000')
    expect(url).toContain('bias=proximity:77.216700,28.631500')
    expect(places).toHaveLength(1)
    expect(places[0]).toMatchObject({
      id: 'geoapify/51f076abc',
      name: 'Nearby Doctor',
      kind: 'doctor',
      address: '12 MG Road, New Delhi 110017, India',
      phone: '+91 98100 11111',
    })
  })

  it('widens the radius once when the area has no listings', async () => {
    vi.stubEnv('VITE_GEOAPIFY_KEY', 'test-key')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okGeo([])) // base radius: nothing mapped
      .mockResolvedValueOnce(okGeo([GEOAPIFY_FEATURE])) // widened radius: found
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[0][0])).toContain('filter=circle:77.216700,28.631500,5000')
    expect(String(fetchMock.mock.calls[1][0])).toContain('filter=circle:77.216700,28.631500,15000')
    expect(places).toHaveLength(1)
  })

  it('falls back to the Overpass chain when Geoapify errors', async () => {
    vi.stubEnv('VITE_GEOAPIFY_KEY', 'test-key')
    const fetchMock = vi
      .fn()
      // keyed provider rejects the request (bad key / quota / outage)…
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ error: { message: 'Invalid API key' } }),
      } as unknown as Response)
      // …then the first keyless Overpass instance answers.
      .mockResolvedValueOnce(okJson([DOCTOR_ELEMENT]))
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })

    expect(places).toHaveLength(1)
    expect(places[0]?.name).toBe('Nearby Doctor')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://overpass-api.de/api/interpreter')
  })

  it('treats an empty keyed answer as final — no Overpass round-trip', async () => {
    vi.stubEnv('VITE_GEOAPIFY_KEY', 'test-key')
    const fetchMock = vi.fn().mockResolvedValue(okGeo([]))
    vi.stubGlobal('fetch', fetchMock)

    const places = await searchNearbyPlaces({ ...PARAMS, kinds: ['doctor'] })

    expect(places).toEqual([])
    // Base + widened radius, both to Geoapify — nothing else was contacted.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).toContain('api.geoapify.com')
    }
  })

  it('reports the active provider for the UI', () => {
    expect(nearbyProvider()).toBe('overpass') // empty key stubbed in beforeEach
    vi.stubEnv('VITE_GEOAPIFY_KEY', 'test-key')
    expect(nearbyProvider()).toBe('geoapify')
  })
})

describe('approximateLocationFromIp', () => {
  it('returns a city-level point from the IP-geolocation service', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, latitude: 28.5245, longitude: 77.2066, city: 'New Delhi' }),
    } as unknown as Response)
    vi.stubGlobal('fetch', fetchMock)

    const result = await approximateLocationFromIp()

    expect(fetchMock.mock.calls[0][0]).toBe('https://ipwho.is/')
    expect(result.point).toEqual({ lat: 28.5245, lon: 77.2066 })
    expect(result.label).toBe('New Delhi')
  })

  it('falls back to region/country when the city is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ success: true, latitude: 21, longitude: 78, region: 'Maharashtra', country: 'India' }),
      } as unknown as Response),
    )
    const result = await approximateLocationFromIp()
    expect(result.label).toBe('Maharashtra')
  })

  it('throws a friendly error when the service reports failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ success: false, message: 'Invalid IP' }),
      } as unknown as Response),
    )
    await expect(approximateLocationFromIp()).rejects.toThrow(/could not get an approximate location/i)
  })

  it('throws a friendly error on a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) } as unknown as Response),
    )
    await expect(approximateLocationFromIp()).rejects.toThrow(/could not get an approximate/i)
  })
})

describe('geocodeArea', () => {
  it('resolves the first match to coordinates', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ lat: '28.5212', lon: '77.2022' }],
    } as unknown as Response)
    vi.stubGlobal('fetch', fetchMock)

    const point = await geocodeArea('Saket, Delhi')

    expect(point).toEqual({ lat: 28.5212, lon: 77.2022 })
    expect(String(fetchMock.mock.calls[0][0])).toContain('nominatim.openstreetmap.org/search')
    expect(String(fetchMock.mock.calls[0][0])).toContain('q=Saket%2C%20Delhi')
  })

  it('returns null when nothing matches', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [] } as unknown as Response),
    )
    await expect(geocodeArea('zzzznowhere')).resolves.toBeNull()
  })

  it('throws a friendly error on a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({}) } as unknown as Response),
    )
    await expect(geocodeArea('Saket')).rejects.toThrow(/could not look up that area/i)
  })
})
