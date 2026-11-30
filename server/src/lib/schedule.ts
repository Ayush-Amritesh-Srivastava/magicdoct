import { z } from 'zod';

/**
 * Schedule primitives: doctor availability (days + time slots), turning a
 * calendar date + slot into a real instant in the practice's timezone, and
 * ranking appointments inside one time slot by booking order ("priority").
 *
 * Pure functions only — unit-tested in server/tests/schedule.test.ts.
 */

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type DayKey = (typeof DAY_KEYS)[number];

/** 24h wall-clock slot, `HH:mm` (what a doctor types into the grid). */
export const SLOT_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidSlot(value: string): boolean {
  return SLOT_RE.test(value);
}

/** Weekday of a `YYYY-MM-DD` calendar date — the date alone decides it. */
export function weekdayKey(dateStr: string): DayKey | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const date = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return DAY_KEYS[(date.getUTCDay() + 6) % 7]; // getUTCDay: 0=Sun → 6=Sun
}

/** Offset (ms) of `timeZone` from UTC at a given instant. */
function timeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const asUtc = Date.UTC(
    num('year'),
    num('month') - 1,
    num('day'),
    num('hour'),
    num('minute'),
    num('second'),
  );
  return asUtc - utcMs;
}

/**
 * The ISO instant at which wall-clock `time` occurs on calendar date
 * `dateStr` in `timeZone` (two-pass offset resolution — correct across DST
 * transitions for the vast majority of zones).
 *
 * Invalid inputs throw — callers validate first, so a bad date/time never
 * reaches the database as `Invalid Date`.
 */
export function zonedInstant(dateStr: string, timeStr: string, timeZone: string): string {
  if (weekdayKey(dateStr) === null) throw new Error('invalid_date');
  if (!isValidSlot(timeStr)) throw new Error('invalid_time');

  const wallAsUtc = Date.parse(`${dateStr}T${timeStr}:00Z`);
  let guess = wallAsUtc - timeZoneOffsetMs(wallAsUtc, timeZone);
  const offset = timeZoneOffsetMs(guess, timeZone);
  if (offset !== timeZoneOffsetMs(wallAsUtc, timeZone)) guess = wallAsUtc - offset;

  const iso = new Date(guess).toISOString();
  if (iso === 'Invalid Date') throw new Error('invalid_date');
  return iso;
}

/* ---- Availability (days → time slots) ---------------------------------- */

/** `{ mon: ['09:00','10:30'], tue: [...] }` — absent day = not working. */
export type Availability = Partial<Record<DayKey, string[]>>;

const availabilityShape = z.partialRecord(
  z.enum(DAY_KEYS),
  z.array(z.string()).max(48, 'A day can have at most 48 slots.'),
);

/**
 * Validate + normalise a raw availability object: drops empty days, removes
 * duplicate/invalid slots, and sorts each day chronologically. Throws zod's
 * error on malformed input so routes can surface a clean 400.
 */
export function parseAvailability(raw: unknown): Availability {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('invalid_availability');
  }
  // Ignore unknown keys (client extras, stale data) instead of rejecting.
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if ((DAY_KEYS as readonly string[]).includes(key)) cleaned[key] = value;
  }
  const parsed = availabilityShape.parse(cleaned);
  const out: Availability = {};
  for (const day of DAY_KEYS) {
    const slots = parsed[day];
    if (!slots) continue;
    const unique = [...new Set(slots)];
    for (const slot of unique) {
      if (!isValidSlot(slot)) {
        throw new Error(`invalid_slot:${slot}`);
      }
    }
    if (unique.length) out[day] = unique.sort();
  }
  return out;
}

/** The slots a doctor works on the weekday of `dateStr`, or null if none. */
export function slotsForDate(availability: Availability, dateStr: string): string[] | null {
  const day = weekdayKey(dateStr);
  if (!day) return null;
  return availability[day]?.length ? [...availability[day]!] : null;
}

/* ---- Priority inside a time slot --------------------------------------- */

export interface ScheduledRow {
  scheduled_for: string;
  created_at: string;
}

/**
 * Booking-order number within each time slot: the first appointment booked
 * for a slot is #1, the next #2, and so on — plus how many share the slot.
 * The input array is not mutated.
 */
export function withPriority<T extends ScheduledRow>(
  rows: T[],
): (T & { priority: number; slotCount: number })[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.scheduled_for;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  const out: (T & { priority: number; slotCount: number })[] = [];
  for (const group of groups.values()) {
    const ordered = [...group].sort((a, b) => a.created_at.localeCompare(b.created_at));
    ordered.forEach((row, i) => out.push({ ...row, priority: i + 1, slotCount: ordered.length }));
  }
  // Preserve the caller's ordering (already sorted by the route).
  const position = new Map(rows.map((row, i) => [row, i] as const));
  return out.sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
}

/** Appointments older than this are removed by the maintenance job. */
export const APPOINTMENT_RETENTION_MS = 30 * 24 * 3_600_000;

/** ISO cutoff: rows scheduled before this are past retention. */
export function appointmentRetentionCutoff(now = Date.now()): string {
  return new Date(now - APPOINTMENT_RETENTION_MS).toISOString();
}
