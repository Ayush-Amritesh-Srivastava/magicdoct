import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NearbyCareSection } from './NearbyCareSection'
import type { HealthReport } from '@/lib/database.types'
import type { NearbyPlace } from '@/lib/nearbyCare'

const mockSearch = vi.fn()
const mockApproxIp = vi.fn()
const mockGeocode = vi.fn()

vi.mock('./nearbyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./nearbyApi')>()),
  searchNearbyPlaces: (...args: unknown[]) => mockSearch(...args),
  approximateLocationFromIp: (...args: unknown[]) => mockApproxIp(...args),
  geocodeArea: (...args: unknown[]) => mockGeocode(...args),
}))

function makeReport(over: Partial<HealthReport> = {}): HealthReport {
  return {
    summary: 'Intermittent chest pain when climbing stairs, likely stable angina to discuss.',
    reportedSymptoms: ['Chest pain', 'Mild shortness of breath'],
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

function makePlace(over: Partial<NearbyPlace> = {}): NearbyPlace {
  return {
    id: 'node/1',
    name: 'Dr. Sharma Heart Clinic',
    kind: 'doctor',
    lat: 28.631,
    lon: 77.21,
    distanceMeters: 420,
    address: 'MG Road, Delhi',
    phone: '+91 98100 11111',
    relatedTo: ['cardiologist'],
    ...over,
  }
}

type GeoResult = 'grant' | 'deny' | 'timeout'

function stubGeolocation(result: GeoResult) {
  const getCurrentPosition = vi.fn(
    (success: PositionCallback, error: PositionErrorCallback) => {
      if (result === 'grant') {
        success({
          coords: { latitude: 28.63, longitude: 77.21, accuracy: 30 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition)
      } else if (result === 'deny') {
        error({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: 'denied' } as GeolocationPositionError)
      } else {
        error({ code: 3, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: 'timeout' } as GeolocationPositionError)
      }
    },
  )
  Object.defineProperty(navigator, 'geolocation', {
    value: { getCurrentPosition } as unknown as Geolocation,
    configurable: true,
  })
  return getCurrentPosition
}

/** jsdom has no Permissions API — stub its state for diagnosis tests. */
function stubPermissionState(state: 'granted' | 'denied' | 'prompt') {
  Object.defineProperty(navigator, 'permissions', {
    value: { query: vi.fn().mockResolvedValue({ state, status: state }) },
    configurable: true,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  // Deterministic provider copy: keyless unless a test opts in with a key,
  // regardless of what's in the developer's .env.
  vi.stubEnv('VITE_GEOAPIFY_KEY', '')
  // jsdom's secure-context value depends on its URL; the component consults it.
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
})

afterEach(() => {
  vi.unstubAllEnvs()
  // jsdom has no geolocation/permissions by default; remove the stubs.
  Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'geolocation')
  Reflect.deleteProperty(navigator as unknown as Record<string, unknown>, 'permissions')
})

describe('NearbyCareSection', () => {
  it('renders the idle state with the CTA and privacy note, without prompting for location', () => {
    render(<NearbyCareSection report={makeReport()} />)
    expect(screen.getByText('Nearby care options')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /use my location to find places near me/i }),
    ).toBeInTheDocument()
    expect(screen.getByText(/never stored and never attached to your assessment/i)).toBeInTheDocument()
    // Keyless build: the note names the public Overpass API, not Geoapify.
    expect(screen.getByText(/public openstreetmap overpass api/i)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /geoapify/i })).not.toBeInTheDocument()
    // Location is only requested after an explicit click.
    expect(mockSearch).not.toHaveBeenCalled()
  })

  it('discloses Geoapify and shows attribution when a key is configured', () => {
    vi.stubEnv('VITE_GEOAPIFY_KEY', 'test-key')

    render(<NearbyCareSection report={makeReport()} />)

    expect(screen.getByText(/sent to the geoapify places api/i)).toBeInTheDocument()
    expect(screen.getByText(/never stored and never attached to your assessment/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /geoapify/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /openstreetmap/i })).toBeInTheDocument()
    // The keyless copy stays out of the way.
    expect(screen.queryByText(/overpass/i)).not.toBeInTheDocument()
  })

  it('finds and renders nearby places after the user clicks', async () => {
    const user = userEvent.setup()
    const getPos = stubGeolocation('grant')
    mockSearch.mockResolvedValue([makePlace(), makePlace({ id: 'node/2', name: 'City Hospital', kind: 'hospital', distanceMeters: 1400, relatedTo: [] })])

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() => expect(screen.getByText('Dr. Sharma Heart Clinic')).toBeInTheDocument())
    expect(screen.getByText('City Hospital')).toBeInTheDocument()
    expect(getPos).toHaveBeenCalledTimes(1)
    expect(mockSearch).toHaveBeenCalledWith(
      expect.objectContaining({ origin: { lat: 28.63, lon: 77.21 } }),
    )
    // Related specialty surfaced as a badge, distance and directions link present.
    expect(screen.getByText('cardiologist')).toBeInTheDocument()
    expect(screen.getByText('420 m')).toBeInTheDocument()
    const dir = screen.getAllByRole('link', { name: /directions/i })
    expect(dir[0]).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=28.631000,77.210000')
    expect(dir[0]).toHaveAttribute('target', '_blank')
  })

  it('shows a blocked-location hint when permission is denied', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() => expect(screen.getByText('Location access is blocked')).toBeInTheDocument())
    expect(mockSearch).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('explains a per-site browser block with exact settings steps', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    stubPermissionState('denied') // browser-level state: this SITE is blocked

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() =>
      expect(screen.getByText('Location access is blocked for this site')).toBeInTheDocument(),
    )
    expect(screen.getByText(/site settings → location → set it to allow/i)).toBeInTheDocument()
  })

  it('points to device location services when the site is allowed but no fix exists', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    stubPermissionState('granted') // allowed here, but the OS refused

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() => expect(screen.getByText('No location available')).toBeInTheDocument())
    expect(screen.getByText(/settings → privacy & security → location/i)).toBeInTheDocument()
  })

  it('explains the insecure-connection hard block (e.g. LAN IP over http)', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true })

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() =>
      expect(screen.getByText('Location needs a secure connection')).toBeInTheDocument(),
    )
    expect(screen.getByText(/http:\/\/localhost/i)).toBeInTheDocument()
  })

  it('labels a geolocation timeout distinctly', async () => {
    const user = userEvent.setup()
    stubGeolocation('timeout')

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() => expect(screen.getByText('Location timed out')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('surfaces a friendly error with a Google Maps fallback when the search fails', async () => {
    const user = userEvent.setup()
    stubGeolocation('grant')
    mockSearch.mockRejectedValue(new Error('Could not reach the OpenStreetMap places service right now. Please try again in a moment.'))

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() =>
      expect(screen.getByText(/could not reach the openstreetmap/i)).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
    // The location was obtained before the search failed — offer Maps directly.
    const fallback = screen.getByRole('link', { name: /search google maps instead/i })
    expect(fallback).toHaveAttribute('href', expect.stringContaining('@28.6300,77.2100'))
  })

  it('offers a Google Maps fallback when nothing is listed nearby', async () => {
    const user = userEvent.setup()
    stubGeolocation('grant')
    mockSearch.mockResolvedValue([])

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() => expect(screen.getByText('No listed places found nearby')).toBeInTheDocument())
    const fallback = screen.getByRole('link', { name: /search google maps instead/i })
    expect(fallback).toHaveAttribute('href', expect.stringContaining('google.com/maps/search/'))
  })

  it('shows the emergency guidance prominently for emergency-level reports', () => {
    render(
      <NearbyCareSection
        report={makeReport({ safetyUrgency: { level: 'emergency', statement: 'Get help now.' } })}
      />,
    )
    expect(screen.getByText('Seek emergency care now')).toBeInTheDocument()
    expect(screen.getByText(/112 in India/)).toBeInTheDocument()
  })

  it('offers the approximate/typed-area rescue when device location is blocked', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    stubPermissionState('denied')

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))

    await waitFor(() => expect(screen.getByText('Location access is blocked for this site')).toBeInTheDocument())
    // Rescue controls appear alongside the explanation.
    expect(screen.getByRole('button', { name: /use approximate location/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/type your area/i)).toBeInTheDocument()
  })

  it('does NOT show the rescue box before any location attempt', () => {
    render(<NearbyCareSection report={makeReport()} />)
    expect(screen.queryByRole('button', { name: /use approximate location/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/type your area/i)).not.toBeInTheDocument()
  })

  it('searches from an approximate network location and labels the results', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    stubPermissionState('denied')
    mockApproxIp.mockResolvedValue({ point: { lat: 28.5245, lon: 77.2066 }, label: 'New Delhi' })
    mockSearch.mockResolvedValue([makePlace()])

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /use approximate location/i })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /use approximate location/i }))

    await waitFor(() => expect(screen.getByText('Dr. Sharma Heart Clinic')).toBeInTheDocument())
    expect(mockApproxIp).toHaveBeenCalledTimes(1)
    expect(mockSearch).toHaveBeenCalledWith(
      expect.objectContaining({ origin: { lat: 28.5245, lon: 77.2066 } }),
    )
    // Approximate origin is clearly labelled on the results.
    expect(screen.getByText(/approximate \(city-level\) location near new delhi/i)).toBeInTheDocument()
  })

  it('geocodes a typed area and searches from there', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    stubPermissionState('granted')
    mockGeocode.mockResolvedValue({ lat: 28.5212, lon: 77.2022 })
    mockSearch.mockResolvedValue([makePlace()])

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))
    const input = await screen.findByLabelText(/type your area/i)
    await user.clear(input)
    await user.type(input, 'Saket, Delhi')
    await user.click(screen.getByRole('button', { name: /search that area/i }))

    await waitFor(() => expect(screen.getByText('Dr. Sharma Heart Clinic')).toBeInTheDocument())
    expect(mockGeocode).toHaveBeenCalledWith('Saket, Delhi')
    expect(mockSearch).toHaveBeenCalledWith(
      expect.objectContaining({ origin: { lat: 28.5212, lon: 77.2022 } }),
    )
    expect(screen.getByText(/searched from “saket, delhi”/i)).toBeInTheDocument()
  })

  it('explains when the typed area matches nothing', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    stubPermissionState('granted')
    mockGeocode.mockResolvedValue(null)

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))
    const input = await screen.findByLabelText(/type your area/i)
    await user.type(input, 'zzzznowhere')
    await user.click(screen.getByRole('button', { name: /search that area/i }))

    await waitFor(() => expect(screen.getByText('No matching area found')).toBeInTheDocument())
    expect(screen.getByText(/try a nearby landmark or a fuller name/i)).toBeInTheDocument()
    expect(mockSearch).not.toHaveBeenCalled()
    // Rescue controls remain so they can try a different area.
    expect(screen.getByLabelText(/type your area/i)).toBeInTheDocument()
  })

  it('surfaces a friendly error when the approximate lookup itself fails', async () => {
    const user = userEvent.setup()
    stubGeolocation('deny')
    stubPermissionState('denied')
    mockApproxIp.mockRejectedValue(new Error('Could not get an approximate location from your network right now. Please try again in a moment.'))

    render(<NearbyCareSection report={makeReport()} />)
    await user.click(screen.getByRole('button', { name: /use my location/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /use approximate location/i })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /use approximate location/i }))

    await waitFor(() => expect(screen.getByText(/could not get an approximate location/i)).toBeInTheDocument())
    expect(mockSearch).not.toHaveBeenCalled()
  })
})
