import type { HealthReport } from '@/lib/database.types'

/**
 * Pure logic for the "nearby care" feature: from a finished health report,
 * decide WHAT kind of care to look for, build the search request for places
 * near a location (Geoapify categories or an Overpass QL query), and
 * parse/rank/format the results from either provider.
 *
 * Everything here is pure and side-effect free (no network, no geolocation)
 * so it is trivially unit-testable. The network call lives in
 * features/nearby/nearbyApi.ts; the browser geolocation call lives in the
 * NearbyCareSection component, only after an explicit user click.
 *
 * Privacy: coordinates only ever flow through these transient computations —
 * they are never persisted and never attached to assessment data.
 */

/** Care facility kinds we search for, mapped from OSM tags. */
export type CareKind = 'doctor' | 'clinic' | 'hospital' | 'pharmacy'

export interface GeoPoint {
  lat: number
  lon: number
}

export interface CareTarget {
  /** Stable specialty id, e.g. 'cardiology'. */
  specialty: string
  /** Human label shown in the UI, e.g. 'cardiologist'. */
  label: string
  /** Keywords that match OSM place names / healthcare:speciality tags. */
  placeKeywords: string[]
}

export interface NearbyPlace {
  /** Stable OSM id, e.g. 'node/123'. */
  id: string
  name: string
  kind: CareKind
  lat: number
  lon: number
  distanceMeters: number
  address: string | null
  phone: string | null
  /** Labels of care targets this place looks related to (specialty/name match). */
  relatedTo: string[]
}

interface SpecialtyRule extends CareTarget {
  /** Keywords matched (word-start) against the report's free text. */
  reportKeywords: string[]
}

export const DEFAULT_RADIUS_M = 5000
export const EMERGENCY_RADIUS_M = 8000

const GENERAL_TARGET: CareTarget = {
  specialty: 'general practice',
  label: 'general physician',
  placeKeywords: ['general', 'physician', 'family', 'polyclinic', 'medical centre', 'medical center'],
}

/**
 * Keyword dictionary mapping report language → care specialty. `reportKeywords`
 * are matched word-start against the report text; `placeKeywords` are matched
 * word-start against OSM place names and healthcare:speciality tags. Coverage
 * is intentionally conservative — unmatched reports fall back to a general
 * physician, and results are always ranked by proximity anyway.
 */
const SPECIALTY_RULES: readonly SpecialtyRule[] = [
  {
    specialty: 'cardiology',
    label: 'cardiologist',
    reportKeywords: ['chest pain', 'cardi', 'heart', 'palpitation'],
    placeKeywords: ['cardio', 'cardiac', 'heart'],
  },
  {
    specialty: 'pulmonology',
    label: 'lung specialist',
    reportKeywords: ['shortness of breath', 'breathless', 'asthma', 'wheez', 'lung'],
    placeKeywords: ['pulmo', 'lung', 'respirat', 'chest'],
  },
  {
    specialty: 'gastroenterology',
    label: 'gastroenterologist',
    reportKeywords: ['stomach', 'digest', 'acidity', 'reflux', 'diarrhea', 'constipat', 'nausea', 'vomit'],
    placeKeywords: ['gastro', 'digest', 'stomach'],
  },
  {
    specialty: 'dermatology',
    label: 'skin specialist',
    reportKeywords: ['skin', 'rash', 'itch', 'hives', 'acne', 'eczema'],
    placeKeywords: ['derma', 'skin'],
  },
  {
    specialty: 'orthopedics',
    label: 'orthopedic doctor',
    reportKeywords: ['bone', 'fracture', 'joint', 'knee', 'back pain', 'sprain', 'arthritis'],
    placeKeywords: ['ortho', 'bone', 'joint'],
  },
  {
    specialty: 'neurology',
    label: 'neurologist',
    reportKeywords: ['migraine', 'headache', 'numbness', 'seizure', 'dizz', 'vertigo'],
    placeKeywords: ['neuro', 'brain'],
  },
  {
    specialty: 'ent',
    label: 'ENT specialist',
    reportKeywords: ['ear', 'nose', 'throat', 'sinus', 'tonsil'],
    placeKeywords: ['ent', 'ear-nose', 'otorhino'],
  },
  {
    specialty: 'ophthalmology',
    label: 'eye doctor',
    reportKeywords: ['eye', 'vision', 'sight'],
    placeKeywords: ['eye', 'ophthalm', 'optal', 'netra'],
  },
  {
    specialty: 'dentistry',
    label: 'dentist',
    reportKeywords: ['tooth', 'teeth', 'dental', 'gum', 'cavity'],
    placeKeywords: ['dental', 'dentist', 'tooth'],
  },
  {
    specialty: 'gynecology',
    label: 'gynecologist',
    reportKeywords: ['pregnan', 'period', 'menstru', 'gynec', 'vaginal', 'pcos'],
    placeKeywords: ['gyn', 'obstet', 'women'],
  },
  {
    specialty: 'psychiatry',
    label: 'mental-health professional',
    reportKeywords: ['anxiety', 'depress', 'panic', 'insomnia', 'stress', 'mental'],
    placeKeywords: ['psych', 'mental', 'counsel'],
  },
  {
    specialty: 'urology',
    label: 'urologist',
    reportKeywords: ['urin', 'kidney', 'bladder', 'uti'],
    placeKeywords: ['uro', 'kidney'],
  },
  {
    specialty: 'endocrinology',
    label: 'diabetes/thyroid specialist',
    reportKeywords: ['diabet', 'thyroid', 'hormone', 'insulin'],
    placeKeywords: ['endocr', 'diabet', 'thyroid'],
  },
]

const KIND_ORDER_BY_URGENCY: Record<HealthReport['safetyUrgency']['level'], CareKind[]> = {
  emergency: ['hospital', 'clinic', 'doctor'],
  prompt: ['doctor', 'clinic', 'hospital'],
  routine: ['doctor', 'clinic'],
  monitor: ['doctor', 'clinic', 'pharmacy'],
}

/** OSM tag filters per care kind (both node and way forms are queried). */
const KIND_FILTERS: Record<CareKind, readonly string[]> = {
  doctor: ['["amenity"="doctors"]', '["healthcare"="doctor"]'],
  clinic: ['["healthcare"="clinic"]'],
  hospital: ['["healthcare"="hospital"]', '["amenity"="hospital"]'],
  pharmacy: ['["amenity"="pharmacy"]', '["healthcare"="pharmacy"]'],
}

const KIND_LABELS: Record<CareKind, string> = {
  doctor: 'doctor',
  clinic: 'clinic',
  hospital: 'hospital',
  pharmacy: 'pharmacy',
}

/**
 * Geoapify Places category keys per care kind (keyed provider — same OSM
 * data, reliable infrastructure). Geoapify's hierarchy means a parent key
 * also returns its subcategories, so clinic_or_praxis covers specialty
 * practices too. Doctor and clinic share one parent; their OSM distinction
 * (amenity=doctors vs healthcare=clinic) is recovered from raw tags.
 */
const GEOAPIFY_CATEGORIES: Record<CareKind, readonly string[]> = {
  doctor: ['healthcare.clinic_or_praxis', 'healthcare.dentist'],
  clinic: ['healthcare.clinic_or_praxis'],
  hospital: ['healthcare.hospital'],
  pharmacy: ['healthcare.pharmacy'],
}

/** Deduped union of Geoapify category keys for the requested care kinds. */
export function buildGeoapifyCategories(kinds: readonly CareKind[]): string[] {
  return [...new Set(kinds.flatMap((k) => GEOAPIFY_CATEGORIES[k]))]
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Word-START match: 'ear' hits 'ear', 'ears', 'earache' but not 'year' or
 * 'hear'. Prefix-only keeps singular/plural/gerund forms working without a
 * stemmer.
 */
function wordStartRegex(keyword: string): RegExp {
  return new RegExp(`\\b${escapeRegExp(keyword.toLowerCase())}`)
}

function matchesAny(text: string, keywords: readonly string[]): boolean {
  return keywords.some((k) => wordStartRegex(k).test(text))
}

/** Great-circle distance in meters. */
export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const R = 6371000
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

/**
 * Which care specialties the report suggests, by matching keywords across the
 * report's free text. Falls back to a general physician; capped at 3 so the UI
 * stays readable.
 */
export function suggestCareTargets(report: HealthReport): CareTarget[] {
  const haystack = [
    report.summary,
    ...report.reportedSymptoms,
    ...report.associatedSymptoms,
    ...report.possibleExplanations.map((e) => `${e.explanation} ${e.whyConsidered}`),
    ...report.relevantAnswers.map((a) => `${a.question} ${a.answer}`),
    ...report.nextSteps,
  ]
    .join(' · ')
    .toLowerCase()

  const matched = SPECIALTY_RULES.filter((r) => matchesAny(haystack, r.reportKeywords))
  return (matched.length > 0 ? matched : [GENERAL_TARGET]).slice(0, 3)
}

/** Facility kinds to include for a given safety-urgency level, in rank order. */
export function facilityKindsForUrgency(level: HealthReport['safetyUrgency']['level']): CareKind[] {
  return KIND_ORDER_BY_URGENCY[level]
}

/** Build the Overpass QL query for the given location, radius, and kinds. */
export function buildOverpassQuery(
  lat: number,
  lon: number,
  radiusMeters: number,
  kinds: readonly CareKind[],
  maxElements = 80,
): string {
  const around = `(around:${Math.round(radiusMeters)},${lat.toFixed(6)},${lon.toFixed(6)})`
  const lines: string[] = []
  for (const kind of kinds) {
    for (const filter of KIND_FILTERS[kind]) {
      lines.push(`node${filter}${around};`)
      lines.push(`way${filter}${around};`)
    }
  }
  return `[out:json][timeout:25];(\n${lines.join('\n')}\n);\nout center ${maxElements};`
}

interface OverpassElement {
  type: string
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  tags?: Record<string, string>
}

function kindFromTags(tags: Record<string, string>): CareKind | null {
  if (tags.amenity === 'doctors' || tags.healthcare === 'doctor') return 'doctor'
  if (tags.healthcare === 'clinic') return 'clinic'
  if (tags.amenity === 'hospital' || tags.healthcare === 'hospital') return 'hospital'
  if (tags.amenity === 'pharmacy' || tags.healthcare === 'pharmacy') return 'pharmacy'
  return null
}

function addressFromTags(tags: Record<string, string>): string | null {
  const full = tags['addr:full']?.trim()
  if (full) return full
  const street =
    tags['addr:housenumber'] && tags['addr:street']
      ? `${tags['addr:housenumber']} ${tags['addr:street']}`
      : (tags['addr:street'] ?? null)
  const parts = [street, tags['addr:suburb'] ?? null, tags['addr:city'] ?? null].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : null
}

function phoneFromTags(tags: Record<string, string>): string | null {
  const raw = tags.phone ?? tags['contact:phone'] ?? tags.mobile ?? tags['contact:mobile'] ?? null
  // OSM sometimes packs multiple numbers into one tag, ';'-separated.
  return raw?.split(';')[0]?.trim() || null
}

/** Which care targets a place looks related to, by specialty tag or name. */
function relatedTargets(
  name: string,
  tags: Record<string, string>,
  targets: readonly CareTarget[],
): string[] {
  const haystack = `${name} ${tags['healthcare:speciality'] ?? ''} ${tags.description ?? ''}`.toLowerCase()
  const labels: string[] = []
  for (const target of targets) {
    // The general-physician fallback would match too many names — skip it.
    if (target.specialty === GENERAL_TARGET.specialty) continue
    if (target.placeKeywords.some((k) => wordStartRegex(k).test(haystack))) labels.push(target.label)
  }
  return labels
}

/**
 * Drop near-duplicate listings (same name within 150 m — e.g. pharmacy chains
 * mapped twice). Input is distance-sorted first, so the closest survives.
 */
function dedupePlaces(places: readonly NearbyPlace[]): NearbyPlace[] {
  const byDistance = [...places].sort((a, b) => a.distanceMeters - b.distanceMeters)
  const kept: NearbyPlace[] = []
  for (const p of byDistance) {
    const dupe = kept.some(
      (k) => k.name.toLowerCase() === p.name.toLowerCase() && haversineMeters(k, p) < 150,
    )
    if (!dupe) kept.push(p)
  }
  return kept
}

/**
 * Parse an Overpass JSON response into ranked NearbyPlaces: within radius,
 * deduped, most-related first, then kind priority, then distance; capped.
 */
export function parseOverpassResponse(
  data: unknown,
  origin: GeoPoint,
  opts: {
    radiusMeters: number
    kinds: readonly CareKind[]
    targets: readonly CareTarget[]
    maxResults?: number
  },
): NearbyPlace[] {
  const elements = (data as { elements?: OverpassElement[] } | null)?.elements
  if (!Array.isArray(elements)) return []

  const places: NearbyPlace[] = []
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat
    const lon = el.lon ?? el.center?.lon
    const tags = el.tags
    if (!tags || lat === undefined || lon === undefined) continue
    const kind = kindFromTags(tags)
    if (!kind) continue
    const distanceMeters = haversineMeters(origin, { lat, lon })
    if (distanceMeters > opts.radiusMeters) continue
    const name = (tags['name:en'] ?? tags.name ?? '').trim() || `Unnamed ${KIND_LABELS[kind]}`
    places.push({
      id: `${el.type}/${el.id}`,
      name,
      kind,
      lat,
      lon,
      distanceMeters,
      address: addressFromTags(tags),
      phone: phoneFromTags(tags),
      relatedTo: relatedTargets(name, tags, opts.targets),
    })
  }

  const deduped = dedupePlaces(places)
  return finalizePlaces(deduped, opts)
}

/**
 * Shared final step for every provider's parser: rank (most target-related
 * first, then urgency kind priority, then closest) and cap the results.
 * Input is expected to be already deduped.
 */
function finalizePlaces(
  places: readonly NearbyPlace[],
  opts: { kinds: readonly CareKind[]; maxResults?: number },
): NearbyPlace[] {
  const kindRank = new Map(opts.kinds.map((k, i) => [k, i]))
  const ranked = [...places]
  ranked.sort((a, b) => {
    // More target matches first…
    const rel = b.relatedTo.length - a.relatedTo.length
    if (rel !== 0) return rel
    // …then kind priority for this urgency…
    const kr = (kindRank.get(a.kind) ?? 99) - (kindRank.get(b.kind) ?? 99)
    if (kr !== 0) return kr
    // …then closest.
    return a.distanceMeters - b.distanceMeters
  })
  return ranked.slice(0, opts.maxResults ?? 8)
}

interface GeoapifyFeature {
  properties?: {
    name?: string
    city?: string
    street?: string
    housenumber?: string
    address_line2?: string
    formatted?: string
    categories?: string[]
    place_id?: string
    lat?: number
    lon?: number
    datasource?: { raw?: Record<string, string> }
  }
  geometry?: { coordinates?: unknown }
}

function kindFromGeoapify(
  categories: readonly string[],
  raw: Record<string, string>,
): CareKind | null {
  if (categories.includes('healthcare.hospital')) return 'hospital'
  if (
    categories.includes('healthcare.pharmacy') ||
    categories.includes('commercial.health_and_beauty.pharmacy')
  ) {
    return 'pharmacy'
  }
  if (categories.includes('healthcare.dentist')) return 'doctor'
  if (categories.includes('healthcare.clinic_or_praxis')) {
    // OSM's doctor's-practice vs clinic distinction survives only in raw tags.
    if (raw.amenity === 'doctors' || raw.healthcare === 'doctor') return 'doctor'
    if (raw.healthcare === 'clinic' || raw.amenity === 'clinic') return 'clinic'
    return 'doctor'
  }
  // Last resort: raw OSM tags, when Geoapify surfaced them.
  return kindFromTags(raw)
}

function addressFromGeoapify(p: NonNullable<GeoapifyFeature['properties']>): string | null {
  const street =
    p.housenumber && p.street ? `${p.housenumber} ${p.street}` : (p.street?.trim() || null)
  const line2 = p.address_line2?.trim() || null
  // address_line2 is the complete postal line for named places (it often
  // already includes the street) — use it alone to avoid repeating the street.
  if (line2 && (!street || line2.includes(street))) return line2
  const parts = [street, line2 ?? (p.city?.trim() || null)].filter(Boolean)
  if (parts.length > 0) return parts.join(', ')
  // Fall back to the formatted address, minus a leading copy of the name.
  const formatted = p.formatted?.trim() || null
  const name = p.name?.trim()
  if (formatted && name && formatted.startsWith(`${name}, `)) return formatted.slice(name.length + 2)
  return formatted
}

/**
 * Parse a Geoapify Places (GeoJSON) response into ranked NearbyPlaces with
 * the same radius/dedupe/ranking/cap rules as the Overpass parser, so the
 * UI behaves identically regardless of which provider answered.
 */
export function parseGeoapifyResponse(
  data: unknown,
  origin: GeoPoint,
  opts: {
    radiusMeters: number
    kinds: readonly CareKind[]
    targets: readonly CareTarget[]
    maxResults?: number
  },
): NearbyPlace[] {
  const features = (data as { features?: GeoapifyFeature[] } | null)?.features
  if (!Array.isArray(features)) return []

  const places: NearbyPlace[] = []
  for (const f of features) {
    const p = f.properties
    if (!p) continue
    // GeoJSON positions are [lon, lat]; properties lat/lon act as fallback.
    const coords = f.geometry?.coordinates
    const geomLon = Array.isArray(coords) ? Number(coords[0]) : NaN
    const geomLat = Array.isArray(coords) ? Number(coords[1]) : NaN
    const lat = Number.isFinite(geomLat) ? geomLat : Number(p.lat)
    const lon = Number.isFinite(geomLon) ? geomLon : Number(p.lon)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue

    const categories = Array.isArray(p.categories) ? p.categories : []
    const raw = (p.datasource?.raw ?? {}) as Record<string, string>
    const kind = kindFromGeoapify(categories, raw)
    if (!kind) continue
    const distanceMeters = haversineMeters(origin, { lat, lon })
    if (distanceMeters > opts.radiusMeters) continue

    const name = (p.name ?? '').trim() || `Unnamed ${KIND_LABELS[kind]}`
    places.push({
      id: p.place_id
        ? `geoapify/${p.place_id}`
        : `geoapify/${lat.toFixed(5)},${lon.toFixed(5)}`,
      name,
      kind,
      lat,
      lon,
      distanceMeters,
      address: addressFromGeoapify(p),
      phone: phoneFromTags(raw),
      // Let category keys join the specialty haystack — e.g.
      // healthcare.clinic_or_praxis.cardiology matches the cardiology rule.
      relatedTo: relatedTargets(
        name,
        { ...raw, description: [raw.description, ...categories].filter(Boolean).join(' ') },
        opts.targets,
      ),
    })
  }
  return finalizePlaces(dedupePlaces(places), opts)
}

/** Compact distance label: "420 m" below a kilometer, else "1.4 km". */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`
  return `${(meters / 1000).toFixed(1)} km`
}

/** Google Maps turn-by-turn directions to a point. */
export function mapsDirectionsUrl(place: GeoPoint): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${place.lat.toFixed(6)},${place.lon.toFixed(6)}`
}

/** Google Maps search anchored near a point (empty-state fallback). */
export function mapsSearchUrl(query: string, near: GeoPoint): string {
  return `https://www.google.com/maps/search/${encodeURIComponent(query)}/@${near.lat.toFixed(4)},${near.lon.toFixed(4)},13z`
}
