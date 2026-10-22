import { useMemo, useState, type FormEvent } from 'react'
import { Globe, MapPin, Navigation, Phone, ShieldCheck } from 'lucide-react'
import type { HealthReport } from '@/lib/database.types'
import {
  DEFAULT_RADIUS_M,
  EMERGENCY_RADIUS_M,
  facilityKindsForUrgency,
  formatDistance,
  mapsDirectionsUrl,
  mapsSearchUrl,
  suggestCareTargets,
  type CareKind,
  type GeoPoint,
  type NearbyPlace,
} from '@/lib/nearbyCare'
import {
  approximateLocationFromIp,
  geocodeArea,
  nearbyProvider,
  searchNearbyPlaces,
} from './nearbyApi'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/**
 * "Nearby care" section on the health report: after a diagnosis, use the
 * device's location (only on an explicit click) to suggest clinics, doctors,
 * and hospitals near the user, related to what the assessment found.
 *
 * Privacy stance: the location is used solely for this search, goes only to
 * the configured places provider (keyed Geoapify, or the public OpenStreetMap
 * Overpass API when no key is set), and is never stored or attached to
 * assessment data. The permission prompt only ever appears after a click.
 */

type NearbyState =
  | { kind: 'idle' }
  | { kind: 'locating' }
  | { kind: 'geocoding' }
  | { kind: 'searching' }
  | { kind: 'ready'; places: NearbyPlace[]; originNote?: string }
  | { kind: 'empty'; origin: GeoPoint; originNote?: string }
  | { kind: 'denied'; title: string; guidance: string }
  | { kind: 'error'; message: string; origin?: GeoPoint }

const KIND_BADGES: Record<CareKind, string> = {
  doctor: 'Doctor',
  clinic: 'Clinic',
  hospital: 'Hospital',
  pharmacy: 'Pharmacy',
}

const IDLE_BUTTON = 'Use my location to find places near me'

function getCurrentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 10_000,
      maximumAge: 5 * 60 * 1000,
    })
  })
}

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? ''
  return `${labels.slice(0, -1).join(', ')}, or ${labels[labels.length - 1]}`
}

/**
 * Turn a failed geolocation attempt into a specific, actionable explanation.
 * Browsers report several distinct failures under the same PERMISSION_DENIED
 * umbrella, so we cross-check the page's security context and the Permissions
 * API to tell the user exactly which setting is in their way:
 *
 * - site-blocked: the browser (or a past "Block" choice) denies this SITE —
 *   device-wide location being ON does not override a per-site block.
 * - os-off: the site is allowed but the OS refused — Windows location
 *   services (or a laptop without a location source) are the usual cause.
 * - insecure: Chrome hard-blocks geolocation on non-HTTPS, non-localhost
 *   pages (e.g. opening the dev server from a phone via LAN IP).
 */
async function describeLocationFailure(error: unknown): Promise<{ title: string; guidance: string }> {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      title: 'Location needs a secure connection',
      guidance:
        'This page is not on a secure connection, so the browser will not share your location. Open the app on http://localhost, or serve it over https://, then try again.',
    }
  }
  const code = (error as GeolocationPositionError | null)?.code
  if (code === 1 /* PERMISSION_DENIED */) {
    try {
      const status = await navigator.permissions?.query({ name: 'geolocation' })
      if (status?.state === 'denied') {
        return {
          title: 'Location access is blocked for this site',
          guidance:
            'Your browser is blocking location for this site specifically — device-wide location being on does not override it. Click the small icon next to the address bar (a pin, lock, or sliders icon) → Site settings → Location → set it to Allow, then press Try again.',
        }
      }
      if (status?.state === 'granted') {
        return {
          title: 'No location available',
          guidance:
            'This site is allowed to use location, but your device could not provide one. Turn location on for this device (on Windows: Settings → Privacy & security → Location → On, and allow desktop apps), then try again.',
        }
      }
    } catch {
      // Permissions API unavailable (e.g. Safari) — fall through to default.
    }
    return {
      title: 'Location access is blocked',
      guidance:
        'If a permission popup appears, choose “Allow”. If nothing appears, allow location for this site: click the icon next to the address bar → Site settings → Location → Allow, then try again.',
    }
  }
  if (code === 3 /* TIMEOUT */) {
    return {
      title: 'Location timed out',
      guidance:
        'Waiting for your location took too long. Stay on the page (a window may be asking for permission) and press Try again.',
    }
  }
  return {
    title: 'No location available',
    guidance:
      'Could not get a fix for your location. Check that this device’s location services are turned on (on Windows: Settings → Privacy & security → Location), then try again.',
  }
}

export function NearbyCareSection({ report }: { report: HealthReport }) {
  const [state, setState] = useState<NearbyState>({ kind: 'idle' })
  const [areaQuery, setAreaQuery] = useState('')

  const targets = useMemo(() => suggestCareTargets(report), [report])
  const kinds = facilityKindsForUrgency(report.safetyUrgency.level)
  const emergency = report.safetyUrgency.level === 'emergency'
  const radiusMeters = emergency ? EMERGENCY_RADIUS_M : DEFAULT_RADIUS_M
  const keyedProvider = nearbyProvider() === 'geoapify'
  const busy =
    state.kind === 'locating' || state.kind === 'searching' || state.kind === 'geocoding'

  /** Shared tail: search for places from a known origin and render the outcome. */
  async function runSearch(coords: GeoPoint, originNote?: string) {
    setState({ kind: 'searching' })
    try {
      const places = await searchNearbyPlaces({ origin: coords, radiusMeters, kinds, targets })
      setState(
        places.length > 0
          ? { kind: 'ready', places, originNote }
          : { kind: 'empty', origin: coords, originNote },
      )
    } catch (e) {
      // searchNearbyPlaces throws NearbySearchError with a friendly message.
      setState({
        kind: 'error',
        message: e instanceof Error ? e.message : 'Something went wrong. Please try again.',
        origin: coords,
      })
    }
  }

  async function findNearby() {
    if (busy) return
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setState({ kind: 'error', message: 'This browser does not support location access.' })
      return
    }

    setState({ kind: 'locating' })
    let coords: GeoPoint
    try {
      const pos = await getCurrentPosition()
      coords = { lat: pos.coords.latitude, lon: pos.coords.longitude }
    } catch (e) {
      const { title, guidance } = await describeLocationFailure(e)
      setState({ kind: 'denied', title, guidance })
      return
    }

    await runSearch(coords)
  }

  /** Fallback when the device cannot provide a fix: city-level via network IP. */
  async function findApproximateLocation() {
    if (busy) return
    setState({ kind: 'locating' })
    try {
      const { point, label } = await approximateLocationFromIp()
      await runSearch(point, `Using an approximate (city-level) location near ${label}.`)
    } catch (e) {
      setState({
        kind: 'error',
        message: e instanceof Error ? e.message : 'Could not get an approximate location.',
      })
    }
  }

  /** Fallback: geocode an area the user types, then search from there. */
  async function searchTypedArea(e: FormEvent) {
    e.preventDefault()
    const query = areaQuery.trim()
    if (!query || busy) return
    setState({ kind: 'geocoding' })
    try {
      const point = await geocodeArea(query)
      if (!point) {
        setState({
          kind: 'denied',
          title: 'No matching area found',
          guidance: `Nothing matched “${query}”. Try a nearby landmark or a fuller name, e.g. “Saket, Delhi”.`,
        })
        return
      }
      await runSearch(point, `Searched from “${query}” — distances are measured from there.`)
    } catch (err) {
      setState({
        kind: 'denied',
        title: 'Could not look up that area',
        guidance:
          err instanceof Error
            ? err.message
            : 'The area lookup failed. Please try again in a moment.',
      })
    }
  }

  const buttonLabel =
    state.kind === 'locating'
      ? 'Locating…'
      : state.kind === 'geocoding'
        ? 'Looking up that area…'
        : state.kind === 'searching'
          ? 'Searching nearby…'
          : state.kind === 'idle'
            ? IDLE_BUTTON
            : state.kind === 'ready'
              ? 'Search again'
              : 'Try again'

  return (
    <Card className="mb-6">
      <CardHeader className="flex-row items-center gap-2 space-y-0">
        <span className="text-primary">
          <MapPin className="size-5" aria-hidden="true" />
        </span>
        <CardTitle className="text-base">Nearby care options</CardTitle>
      </CardHeader>
      <CardContent>
        {emergency && (
          <Alert variant="destructive" className="mb-4" live>
            <AlertTitle>Seek emergency care now</AlertTitle>
            <AlertDescription>
              If any of these symptoms feel severe — chest pressure, trouble breathing, fainting, or
              anything rapidly worsening — call your local emergency number (112 in India) instead of
              waiting for an appointment.
            </AlertDescription>
          </Alert>
        )}

        <p className="text-sm text-muted-foreground">
          Based on your assessment, it may help to look for a {joinLabels(targets.map((t) => t.label))}
          . Use your location to find {kinds.join(', ')} places near you.
        </p>

        <CardDescription className="mt-3 flex items-start gap-1.5 text-xs">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>
            Your location is used only for this search. It is sent to{' '}
            {keyedProvider
              ? 'the Geoapify places API (OpenStreetMap data)'
              : 'the public OpenStreetMap Overpass API'}{' '}
            to find places — it is never stored and never attached to your assessment. If your
            device cannot provide a location, the optional fallbacks send only your approximate
            network location (ipwho.is) or the area you type (OpenStreetMap geocoder) — nothing is
            stored either way.
          </span>
        </CardDescription>

        <div className="mt-4">
          <Button onClick={() => void findNearby()} loading={busy} variant={state.kind === 'idle' ? 'default' : 'outline'}>
            {state.kind === 'idle' && <MapPin aria-hidden="true" />}
            {state.kind === 'ready' && <MapPin aria-hidden="true" />}
            {buttonLabel}
          </Button>
          {state.kind === 'searching' && (
            <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
              {keyedProvider
                ? 'Searching nearby places — usually just a couple of seconds.'
                : 'Searching OpenStreetMap — this can take up to about half a minute if the public service is busy.'}
            </p>
          )}
        </div>

        {state.kind === 'denied' && (
          <Alert variant="warning" className="mt-4">
            <AlertTitle>{state.title}</AlertTitle>
            <AlertDescription>{state.guidance}</AlertDescription>
          </Alert>
        )}

        {/* Rescue path when the device cannot provide a location: search        anyway from a city-level network location or from an area the user types. */}
        {state.kind === 'denied' && (
          <div className="mt-4 space-y-3 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">Still want nearby suggestions?</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void findApproximateLocation()}
                loading={busy}
              >
                <Globe aria-hidden="true" /> Use approximate location (city-level)
              </Button>
            </div>
            <form onSubmit={(e) => void searchTypedArea(e)} className="flex flex-wrap items-center gap-2">
              <label htmlFor="magicdoct-nearby-area" className="sr-only">
                Or type your area
              </label>
              <Input
                id="magicdoct-nearby-area"
                value={areaQuery}
                onChange={(e) => setAreaQuery(e.target.value)}
                placeholder="Or type your area — e.g. Saket, Delhi"
                className="h-9 w-64"
                autoComplete="off"
              />
              <Button type="submit" variant="outline" size="sm" loading={busy}>
                Search that area
              </Button>
            </form>
          </div>
        )}

        {state.kind === 'error' && (
          <Alert variant="destructive" className="mt-4" live>
            <AlertTitle>Could not search nearby</AlertTitle>
            <AlertDescription>
              {state.message}
              {state.origin && (
                <>
                  {' '}
                  You can{' '}
                  <a
                    href={mapsSearchUrl('clinic or doctor near me', state.origin)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    search Google Maps instead
                  </a>
                  .
                </>
              )}
            </AlertDescription>
          </Alert>
        )}

        {state.kind === 'empty' && (
          <Alert variant="info" className="mt-4">
            <AlertTitle>No listed places found nearby</AlertTitle>
            <AlertDescription>
              Nothing was listed within {formatDistance(radiusMeters)} of your location.{' '}
              {state.originNote && <>{state.originNote} </>}
              <a
                href={mapsSearchUrl('clinic or doctor near me', state.origin)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Search Google Maps instead
              </a>
              , or try again from a more central location.
            </AlertDescription>
          </Alert>
        )}

        {state.kind === 'ready' && (
          <>
            <p className="mt-4 text-xs font-medium text-muted-foreground" aria-live="polite">
              {state.places.length} place{state.places.length === 1 ? '' : 's'} found, most relevant
              and closest first
            </p>
            {state.originNote && (
              <p className="mt-1 text-xs text-muted-foreground">{state.originNote}</p>
            )}
            <ul className="mt-2 space-y-3">
              {state.places.map((place) => (
                <li key={place.id} className="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{place.name}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Badge variant="muted">{KIND_BADGES[place.kind]}</Badge>
                      {place.relatedTo.map((label) => (
                        <Badge key={label} variant="default">
                          {label}
                        </Badge>
                      ))}
                    </div>
                    {place.address && (
                      <p className="mt-1.5 text-xs text-muted-foreground">{place.address}</p>
                    )}
                    {place.phone && (
                      <a
                        href={`tel:${place.phone.replace(/[^+\d]/g, '')}`}
                        className="mt-1 flex items-center gap-1.5 text-xs text-primary hover:underline"
                      >
                        <Phone className="size-3.5" aria-hidden="true" /> {place.phone}
                      </a>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <span className="text-xs text-muted-foreground">
                      {formatDistance(place.distanceMeters)}
                    </span>
                    <a
                      href={mapsDirectionsUrl(place)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: 'outline', size: 'sm' })}
                    >
                      <Navigation className="size-3.5" aria-hidden="true" /> Directions
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        <p className="mt-4 text-xs text-muted-foreground">
          Listings come from{' '}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline-offset-4 hover:underline"
          >
            OpenStreetMap
          </a>{' '}
          and may be incomplete — call ahead to confirm.
          {keyedProvider && (
            <>
              {' '}
              Powered by{' '}
              <a
                href="https://www.geoapify.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline-offset-4 hover:underline"
              >
                Geoapify
              </a>
              .
            </>
          )}{' '}
          Suggested places are informational, not a referral, and not a diagnosis.
        </p>
      </CardContent>
    </Card>
  )
}
