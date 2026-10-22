import { describe, it, expect } from 'vitest'
import type { HealthReport } from '@/lib/database.types'
import {
  buildGeoapifyCategories,
  buildOverpassQuery,
  facilityKindsForUrgency,
  formatDistance,
  haversineMeters,
  mapsDirectionsUrl,
  mapsSearchUrl,
  parseGeoapifyResponse,
  parseOverpassResponse,
  suggestCareTargets,
  type CareTarget,
} from './nearbyCare'

function makeReport(over: Partial<HealthReport> = {}): HealthReport {
  return {
    summary: 'You reported a dry cough and mild fever for two days.',
    reportedSymptoms: ['Dry cough', 'Mild fever'],
    timeline: null,
    relevantAnswers: [],
    possibleExplanations: [],
    missingInformation: [],
    associatedSymptoms: [],
    safetyUrgency: { level: 'routine', statement: 'Monitor your symptoms.' },
    nextSteps: [],
    questionsForClinician: [],
    limitations: 'Informational guidance only.',
    ...over,
  }
}

const CARDIO: CareTarget = {
  specialty: 'cardiology',
  label: 'cardiologist',
  placeKeywords: ['cardio', 'cardiac', 'heart'],
}
const GENERAL: CareTarget = {
  specialty: 'general practice',
  label: 'general physician',
  placeKeywords: ['general'],
}

describe('haversineMeters', () => {
  it('is zero for the same point', () => {
    expect(haversineMeters({ lat: 28.63, lon: 77.21 }, { lat: 28.63, lon: 77.21 })).toBe(0)
  })

  it('matches the known ~1112 m per 0.01° of latitude', () => {
    const d = haversineMeters({ lat: 28.63, lon: 77.21 }, { lat: 28.64, lon: 77.21 })
    expect(d).toBeCloseTo(1112, -1)
  })
})

describe('suggestCareTargets', () => {
  it('maps report keywords to the matching specialty', () => {
    const report = makeReport({
      summary: 'Intermittent chest pain when climbing stairs.',
      reportedSymptoms: ['Chest pain', 'Mild shortness of breath'],
    })
    const targets = suggestCareTargets(report)
    expect(targets.map((t) => t.specialty)).toContain('cardiology')
    expect(targets[0]?.label).toBe('cardiologist')
  })

  it('does not match keywords inside unrelated words (prefix word-start only)', () => {
    // 'year' must not trigger the 'ear' (ENT) rule.
    const report = makeReport({ summary: 'Symptoms started three weeks ago.', reportedSymptoms: ['Fatigue'] })
    const specialties = suggestCareTargets(report).map((t) => t.specialty)
    expect(specialties).not.toContain('ent')
  })

  it('falls back to a general physician when nothing matches', () => {
    const report = makeReport({ summary: 'Feeling odd with vague unease.', reportedSymptoms: [] })
    const targets = suggestCareTargets(report)
    expect(targets).toHaveLength(1)
    expect(targets[0]?.specialty).toBe('general practice')
  })

  it('caps to three targets', () => {
    const report = makeReport({
      summary: 'chest pain, skin rash, and anxiety together',
      reportedSymptoms: ['Chest pain', 'Rash', 'Anxiety'],
    })
    expect(suggestCareTargets(report).length).toBeLessThanOrEqual(3)
  })
})

describe('facilityKindsForUrgency', () => {
  it('prioritizes hospitals for emergency, clinics/doctors otherwise', () => {
    expect(facilityKindsForUrgency('emergency')[0]).toBe('hospital')
    expect(facilityKindsForUrgency('prompt')[0]).toBe('doctor')
    expect(facilityKindsForUrgency('routine')).toEqual(['doctor', 'clinic'])
    expect(facilityKindsForUrgency('monitor')).toContain('pharmacy')
  })
})

describe('buildOverpassQuery', () => {
  it('includes radius, coordinates, node+way for each kind, and a result cap', () => {
    const q = buildOverpassQuery(28.6315, 77.2167, 5000, ['doctor', 'clinic'])
    expect(q).toContain('[out:json]')
    expect(q).toContain('(around:5000,28.631500,77.216700)')
    expect(q).toContain('node["amenity"="doctors"](around:5000')
    expect(q).toContain('way["amenity"="doctors"](around:5000')
    expect(q).toContain('node["healthcare"="clinic"](around:5000')
    expect(q).toContain('out center 80;')
    expect(q).not.toContain('"hospital"')
  })
})

describe('parseOverpassResponse', () => {
  const origin = { lat: 28.63, lon: 77.21 }

  const elements = [
    {
      type: 'node',
      id: 1,
      lat: 28.631, // ~130 m away
      lon: 77.21,
      tags: { amenity: 'doctors', name: 'Dr. Sharma Heart Clinic', phone: '+91 98100 11111' },
    },
    {
      type: 'way',
      id: 2,
      center: { lat: 28.635, lon: 77.214 },
      tags: { healthcare: 'hospital', name: 'City Hospital', 'addr:street': 'MG Road', 'addr:city': 'Delhi' },
    },
    {
      type: 'node',
      id: 3,
      lat: 29.63, // ~110 km away — must be filtered out
      lon: 78.21,
      tags: { amenity: 'pharmacy', name: 'Far Away Chemists' },
    },
    { type: 'node', id: 4, lat: 28.632, lon: 77.211, tags: { amenity: 'cafe', name: 'Cafe' } },
    { type: 'node', id: 5, lat: 28.633, lon: 77.212 }, // no tags — skipped
    {
      type: 'node',
      id: 6,
      lat: 28.6305,
      lon: 77.2105,
      tags: { amenity: 'doctors', 'name:en': 'Care Clinic', 'contact:phone': '011-23334444;+91-99999-00000' },
    },
  ]

  const parse = (maxResults?: number) =>
    parseOverpassResponse({ elements }, origin, {
      radiusMeters: 5000,
      kinds: ['doctor', 'clinic', 'hospital'],
      targets: [CARDIO, GENERAL],
      maxResults,
    })

  it('keeps in-radius recognized places and drops far/untagged ones', () => {
    const places = parse()
    const names = places.map((p) => p.name)
    expect(names).toContain('Dr. Sharma Heart Clinic')
    expect(names).toContain('City Hospital')
    expect(names).not.toContain('Far Away Chemists')
    expect(names).not.toContain('Cafe')
  })

  it('ranks target-related places first and computes distances', () => {
    const places = parse()
    expect(places[0]?.name).toBe('Dr. Sharma Heart Clinic')
    expect(places[0]?.relatedTo).toEqual(['cardiologist'])
    expect(places[0]?.distanceMeters).toBeGreaterThan(0)
    expect(places[0]?.distanceMeters).toBeLessThan(1000)
  })

  it('extracts address, first phone number, and name fallbacks', () => {
    const places = parse()
    const hospital = places.find((p) => p.name === 'City Hospital')
    expect(hospital?.address).toBe('MG Road, Delhi')
    const clinic = places.find((p) => p.name === 'Care Clinic')
    // Multi-number phone tags: first entry wins.
    expect(clinic?.phone).toBe('011-23334444')
  })

  it('names unnamed places and dedupes near-identical entries', () => {
    const data = {
      elements: [
        { type: 'node', id: 10, lat: 28.631, lon: 77.21, tags: { amenity: 'pharmacy' } },
        {
          type: 'node',
          id: 11,
          lat: 28.63101, // ~1 m from #10 with the same name below
          lon: 77.21001,
          tags: { amenity: 'pharmacy', name: 'Apollo Pharmacy' },
        },
        {
          type: 'node',
          id: 12,
          lat: 28.63102,
          lon: 77.21002,
          tags: { amenity: 'pharmacy', name: 'Apollo Pharmacy' },
        },
      ],
    }
    const places = parseOverpassResponse(data, origin, {
      radiusMeters: 5000,
      kinds: ['pharmacy'],
      targets: [GENERAL],
    })
    const apollo = places.filter((p) => p.name === 'Apollo Pharmacy')
    expect(apollo).toHaveLength(1)
    expect(places.map((p) => p.name)).toContain('Unnamed pharmacy')
  })

  it('caps the number of results', () => {
    expect(parse(1)).toHaveLength(1)
  })

  it('returns [] for garbage input', () => {
    expect(parseOverpassResponse(null, origin, { radiusMeters: 1, kinds: [], targets: [] })).toEqual([])
    expect(parseOverpassResponse({}, origin, { radiusMeters: 1, kinds: [], targets: [] })).toEqual([])
  })
})

describe('buildGeoapifyCategories', () => {
  it('unions and dedupes category keys across the requested kinds', () => {
    expect(buildGeoapifyCategories(['doctor', 'clinic'])).toEqual([
      'healthcare.clinic_or_praxis',
      'healthcare.dentist',
    ])
    expect(buildGeoapifyCategories(['hospital'])).toEqual(['healthcare.hospital'])
    expect(buildGeoapifyCategories(['pharmacy'])).toEqual(['healthcare.pharmacy'])
  })
})

describe('parseGeoapifyResponse', () => {
  const origin = { lat: 28.63, lon: 77.21 }

  const doctorFeature = {
    type: 'Feature',
    properties: {
      name: 'Dr. Sharma Heart Clinic',
      place_id: '51f07665660fc4024059dc0a',
      categories: [
        'healthcare',
        'healthcare.clinic_or_praxis',
        'healthcare.clinic_or_praxis.cardiology',
      ],
      street: 'MG Road',
      housenumber: '12',
      city: 'New Delhi',
      address_line2: 'New Delhi 110017, India',
      formatted: 'Dr. Sharma Heart Clinic, 12 MG Road, New Delhi 110017, India',
      datasource: {
        raw: {
          amenity: 'doctors',
          phone: '+91 98100 11111',
          'healthcare:speciality': 'cardiology',
        },
      },
    },
    geometry: { type: 'Point', coordinates: [77.21, 28.631] }, // ~110 m north
  }

  const parse = (
    features: unknown[],
    over: Partial<{ radiusMeters: number; kinds: ('doctor' | 'clinic' | 'hospital' | 'pharmacy')[]; maxResults: number }> = {},
  ) =>
    parseGeoapifyResponse({ type: 'FeatureCollection', features }, origin, {
      radiusMeters: 5000,
      kinds: ['doctor', 'clinic'],
      targets: [CARDIO],
      ...over,
    })

  it('maps a keyed feature to a NearbyPlace with address, phone, and specialty match', () => {
    const places = parse([doctorFeature])
    expect(places).toHaveLength(1)
    expect(places[0]).toMatchObject({
      id: 'geoapify/51f07665660fc4024059dc0a',
      name: 'Dr. Sharma Heart Clinic',
      kind: 'doctor',
      address: '12 MG Road, New Delhi 110017, India',
      phone: '+91 98100 11111',
      relatedTo: ['cardiologist'],
    })
    expect(places[0]?.distanceMeters).toBeGreaterThan(0)
    expect(places[0]?.distanceMeters).toBeLessThan(1000)
  })

  it('does not repeat the street when address_line2 already contains it', () => {
    const places = parse([
      {
        type: 'Feature',
        properties: {
          name: 'New Delhi Municipal Council Polyclinic',
          place_id: 'abc',
          categories: ['healthcare.clinic_or_praxis'],
          street: 'Shaheed Bhagat Singh Marg',
          housenumber: '',
          city: 'New Delhi',
          address_line2:
            'Shaheed Bhagat Singh Marg, Chanakya Puri Tehsil, New Delhi - 110001, India',
          datasource: { raw: { amenity: 'clinic' } },
        },
        geometry: { type: 'Point', coordinates: [77.2111811, 28.633024] },
      },
    ])
    expect(places[0]?.address).toBe(
      'Shaheed Bhagat Singh Marg, Chanakya Puri Tehsil, New Delhi - 110001, India',
    )
    expect(places[0]?.kind).toBe('clinic')
  })

  it('maps kinds from categories, recovering doctor vs clinic from raw tags', () => {
    const feature = (
      placeId: string,
      categories: string[],
      raw: Record<string, string>,
      lon: number,
    ) => ({
      type: 'Feature',
      properties: { name: `Place ${placeId}`, place_id: placeId, categories, datasource: { raw } },
      geometry: { type: 'Point', coordinates: [lon, 28.631] },
    })
    const places = parse([
      feature('a', ['healthcare.clinic_or_praxis'], { healthcare: 'clinic' }, 77.21),
      feature('b', ['healthcare.clinic_or_praxis'], {}, 77.211),
      feature('c', ['healthcare.hospital'], {}, 77.212),
      feature('d', ['healthcare.pharmacy'], { amenity: 'pharmacy' }, 77.213),
      feature('e', ['healthcare.dentist'], {}, 77.214),
    ])
    const kindOf = (name: string) => places.find((p) => p.name === name)?.kind
    expect(kindOf('Place a')).toBe('clinic')
    expect(kindOf('Place b')).toBe('doctor')
    expect(kindOf('Place c')).toBe('hospital')
    expect(kindOf('Place d')).toBe('pharmacy')
    expect(kindOf('Place e')).toBe('doctor')
  })

  it('drops out-of-radius and non-healthcare features, and tolerates garbage input', () => {
    const far = { ...doctorFeature, geometry: { type: 'Point', coordinates: [78.21, 29.63] } }
    const cafe = {
      type: 'Feature',
      properties: { name: 'Corner Cafe', categories: ['catering.cafe'] },
      geometry: { type: 'Point', coordinates: [77.21, 28.631] },
    }
    expect(parse([far, cafe])).toEqual([])
    expect(
      parseGeoapifyResponse(null, origin, { radiusMeters: 1, kinds: [], targets: [] }),
    ).toEqual([])
    expect(parseGeoapifyResponse({}, origin, { radiusMeters: 1, kinds: [], targets: [] })).toEqual([])
  })

  it('dedupes near-identical entries and caps results', () => {
    const twin = (placeId: string, name: string, coords: [number, number]) => ({
      type: 'Feature',
      properties: { name, place_id: placeId, categories: ['healthcare.pharmacy'] },
      geometry: { type: 'Point', coordinates: coords },
    })
    const places = parse(
      [
        twin('x1', 'Apollo Pharmacy', [77.21, 28.631]),
        twin('x2', 'Apollo Pharmacy', [77.21001, 28.63101]), // ~1 m from x1
        twin('x3', 'MedPlus', [77.211, 28.631]),
      ],
      { kinds: ['pharmacy'], maxResults: 2 },
    )
    expect(places).toHaveLength(2)
    expect(places.filter((p) => p.name === 'Apollo Pharmacy')).toHaveLength(1)
  })
})

describe('formatDistance', () => {
  it('formats meters and kilometers', () => {
    expect(formatDistance(350)).toBe('350 m')
    expect(formatDistance(1499)).toBe('1.5 km')
    expect(formatDistance(3)).toBe('10 m') // floors to a sane minimum label
  })
})

describe('maps URLs', () => {
  it('builds a directions URL with coordinates', () => {
    expect(mapsDirectionsUrl({ lat: 28.63, lon: 77.21 })).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=28.630000,77.210000',
    )
  })

  it('builds a search URL anchored near the user', () => {
    const url = mapsSearchUrl('clinic or doctor near me', { lat: 28.63, lon: 77.21 })
    expect(url).toContain('https://www.google.com/maps/search/clinic')
    expect(url).toContain('@28.6300,77.2100,13z')
  })
})
