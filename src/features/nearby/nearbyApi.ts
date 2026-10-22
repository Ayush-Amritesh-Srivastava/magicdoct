import {
  buildGeoapifyCategories,
  buildOverpassQuery,
  parseGeoapifyResponse,
  parseOverpassResponse,
  type CareKind,
  type CareTarget,
  type GeoPoint,
  type NearbyPlace,
} from '@/lib/nearbyCare'

/**
 * Nearby-care feature API — a keyed Geoapify Places search when configured,
 * falling back to the public OpenStreetMap Overpass network when not.
 *
 * Deliberately NOT routed through our backend: the only coordinates involved
 * are the ones the user's browser obtains after an explicit click, and the
 * only destinations are public places-search services (Geoapify is keyed and
 * domain-locked; Overpass is keyless and CORS-enabled). Nothing about the
 * search is stored or attached to the assessment.
 *
 * Both providers serve the same underlying OSM data — Geoapify just runs it
 * on reliable infrastructure. The Overpass network is public and best-effort:
 * the main instance and its lz4 twin periodically get overloaded (HTTP 504),
 * and reachability varies by network (some ISPs/routes can't reach every
 * mirror), so a keyless search tries several independent public instances
 * with a short per-instance timeout, and a successful-but-empty answer is
 * retried once at a much wider radius before we tell the user nothing was
 * found.
 */

/** Geoapify Places endpoint (keyed provider). */
const GEOAPIFY_ENDPOINT = 'https://api.geoapify.com/v2/places'

/** Page size for a keyed search — plenty of candidates for ranking/deduping. */
const GEOAPIFY_LIMIT = 100

/** Public Overpass instances, in order of preference. */
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
] as const

/**
 * Per-instance cap. Kept deliberately short: a slow answer should fail over
 * to the next instance quickly rather than leave the user staring at a
 * spinner. Healthy instances answer this query in well under this.
 */
const TIMEOUT_MS = 12_000

/** Second-chance radius when the area around the user has no listings. */
const WIDEN_RADIUS_M = 15_000

/** Shared search parameters for both providers. */
export interface NearbySearchParams {
  origin: GeoPoint
  radiusMeters: number
  kinds: readonly CareKind[]
  targets: readonly CareTarget[]
  maxResults?: number
}

/**
 * Optional Geoapify key (free tier, no card: https://myprojects.geoapify.com).
 * Read at call time so the build-time env decides the provider; without a key
 * the search runs entirely keyless against public Overpass, exactly as before.
 */
function geoapifyKey(): string | null {
  const key = (import.meta.env.VITE_GEOAPIFY_KEY ?? '').trim()
  return key.length > 0 ? key : null
}

/** Which places provider this build tries first (for UI copy/attribution). */
export function nearbyProvider(): 'geoapify' | 'overpass' {
  return geoapifyKey() ? 'geoapify' : 'overpass'
}

/**
 * Approximate (city-level) location derived from the device's public IP via
 * ipwho.is — keyless, CORS-open, no account. Used only when the user clicks
 * the explicit "use approximate location" fallback after device location
 * failed; the coordinates follow the same never-stored path as precise ones.
 */
export async function approximateLocationFromIp(): Promise<{ point: GeoPoint; label: string }> {
  const { signal, done } = withTimeout(TIMEOUT_MS)
  try {
    const res = await fetch('https://ipwho.is/', {
      signal,
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) throw new Error(`ipwho.is responded ${res.status}`)
    const data = (await res.json()) as {
      success?: boolean
      latitude?: number
      longitude?: number
      city?: string
      region?: string
      country?: string
    }
    if (
      data.success === false ||
      typeof data.latitude !== 'number' ||
      typeof data.longitude !== 'number'
    ) {
      throw new Error('ipwho.is returned no position')
    }
    return {
      point: { lat: data.latitude, lon: data.longitude },
      label: data.city || data.region || data.country || 'your area',
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('The approximate-location lookup timed out. Please try again.')
    }
    throw new Error(
      'Could not get an approximate location from your network right now. Please try again in a moment.',
    )
  } finally {
    done()
  }
}

/**
 * Resolve a place name the user typed (e.g. "Saket, Delhi") to coordinates
 * via OpenStreetMap's Nominatim geocoder — keyless and CORS-open. Returns
 * null when nothing matches, so the caller can ask for a different query.
 */
export async function geocodeArea(query: string): Promise<GeoPoint | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`
  const { signal, done } = withTimeout(TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`Nominatim responded ${res.status}`)
    const data = (await res.json()) as Array<{ lat: string; lon: string }>
    const first = data[0]
    if (!first) return null
    const lat = Number(first.lat)
    const lon = Number(first.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
    return { lat, lon }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('The area lookup timed out. Please try again.')
    }
    throw new Error('Could not look up that area right now. Please try again in a moment.')
  } finally {
    done()
  }
}

/** Search failed on every endpoint; message is already user-friendly. */
export class NearbySearchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NearbySearchError'
  }
}

function withTimeout(ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, done: () => clearTimeout(timer) }
}

async function queryEndpoint(endpoint: string, query: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: `data=${encodeURIComponent(query)}`,
    signal,
  })
  if (!res.ok) throw new Error(`Overpass responded ${res.status}`)
  return res.json()
}

/**
 * Keyed search via Geoapify: same OSM-derived data as Overpass, but from
 * managed infrastructure (no 504 pile-ups). Mirrors the Overpass behaviour —
 * base radius first, one wider-radius retry before accepting "none found" —
 * and throws on failure so searchNearbyPlaces can fall back to Overpass.
 */
async function searchGeoapify(params: NearbySearchParams, key: string): Promise<NearbyPlace[]> {
  const categories = buildGeoapifyCategories(params.kinds).join(',')
  const lat = params.origin.lat.toFixed(6)
  const lon = params.origin.lon.toFixed(6)

  const run = async (radiusMeters: number): Promise<NearbyPlace[]> => {
    const url =
      `${GEOAPIFY_ENDPOINT}?apiKey=${encodeURIComponent(key)}` +
      `&categories=${categories}` +
      `&filter=circle:${lon},${lat},${radiusMeters}` +
      `&bias=proximity:${lon},${lat}` +
      `&limit=${GEOAPIFY_LIMIT}&lang=en`
    const { signal, done } = withTimeout(TIMEOUT_MS)
    try {
      const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
      if (!res.ok) throw new Error(`Geoapify responded ${res.status}`)
      const data: unknown = await res.json()
      return parseGeoapifyResponse(data, params.origin, {
        radiusMeters,
        kinds: params.kinds,
        targets: params.targets,
        maxResults: params.maxResults,
      })
    } finally {
      done()
    }
  }

  const places = await run(params.radiusMeters)
  return places.length > 0 ? places : run(WIDEN_RADIUS_M)
}

/**
 * Search for care places near `origin`. The query is built from the report's
 * suggested care targets and urgency-appropriate facility kinds; results are
 * parsed, deduped, ranked, and capped identically for every provider (see
 * parseGeoapifyResponse / parseOverpassResponse).
 *
 * Provider chain: when a Geoapify key is configured, that search runs first;
 * if it *errors*, we fall back to the keyless Overpass instance chain. An
 * empty Geoapify answer is still trusted as final — both providers serve the
 * same OSM data — and only after a successful-but-empty result is one
 * wider-radius attempt made (sparse OSM coverage is common outside cities).
 */
export async function searchNearbyPlaces(params: NearbySearchParams): Promise<NearbyPlace[]> {
  const key = geoapifyKey()
  if (key) {
    try {
      return await searchGeoapify(params, key)
    } catch {
      // Keyed provider failed (bad key, quota, outage) — fall through to the
      // keyless Overpass chain below.
    }
  }

  const baseQuery = buildOverpassQuery(
    params.origin.lat,
    params.origin.lon,
    params.radiusMeters,
    params.kinds,
  )
  const wideQuery = buildOverpassQuery(
    params.origin.lat,
    params.origin.lon,
    WIDEN_RADIUS_M,
    params.kinds,
  )

  const parse = (data: unknown, radiusMeters: number) =>
    parseOverpassResponse(data, params.origin, {
      radiusMeters,
      kinds: params.kinds,
      targets: params.targets,
      maxResults: params.maxResults,
    })

  let lastError: unknown = null
  for (const endpoint of ENDPOINTS) {
    const runQuery = async (query: string, radiusMeters: number): Promise<NearbyPlace[]> => {
      const { signal, done } = withTimeout(TIMEOUT_MS)
      try {
        const data = await queryEndpoint(endpoint, query, signal)
        return parse(data, radiusMeters)
      } finally {
        done()
      }
    }
    try {
      let places = await runQuery(baseQuery, params.radiusMeters)
      if (places.length === 0) {
        // The instance answered, but nothing is mapped nearby — try the
        // same area at a much wider radius before accepting "none found".
        places = await runQuery(wideQuery, WIDEN_RADIUS_M)
      }
      return places
    } catch (e) {
      lastError = e
    }
  }

  throw new NearbySearchError(
    lastError instanceof DOMException && lastError.name === 'AbortError'
      ? 'The nearby search timed out. Please try again.'
      : 'Could not reach the OpenStreetMap places service right now. Please try again in a moment.',
  )
}
