import { describe, it, expect } from 'vitest';
import {
  DAY_KEYS,
  appointmentRetentionCutoff,
  isValidSlot,
  parseAvailability,
  slotsForDate,
  weekdayKey,
  withPriority,
  zonedInstant,
  APPOINTMENT_RETENTION_MS,
} from '../src/lib/schedule.js';

describe('weekdayKey', () => {
  it('maps calendar dates to mon..sun keys', () => {
    // 2026-11-30 is a Monday, 2026-12-06 a Sunday.
    expect(weekdayKey('2026-11-30')).toBe('mon');
    expect(weekdayKey('2026-12-01')).toBe('tue');
    expect(weekdayKey('2026-12-06')).toBe('sun');
  });

  it('rejects malformed dates', () => {
    expect(weekdayKey('30-11-2026')).toBeNull();
    expect(weekdayKey('2026-13-01')).toBeNull();
    expect(weekdayKey('not-a-date')).toBeNull();
  });
});

describe('isValidSlot', () => {
  it('accepts 24h HH:mm within range', () => {
    expect(isValidSlot('00:00')).toBe(true);
    expect(isValidSlot('09:30')).toBe(true);
    expect(isValidSlot('23:59')).toBe(true);
  });

  it('rejects out-of-range and malformed times', () => {
    expect(isValidSlot('24:00')).toBe(false);
    expect(isValidSlot('9:30')).toBe(false);
    expect(isValidSlot('09:60')).toBe(false);
    expect(isValidSlot('0930')).toBe(false);
    expect(isValidSlot('')).toBe(false);
  });
});

describe('zonedInstant', () => {
  it('resolves a wall-clock slot in the practice timezone', () => {
    // 09:00 in Kolkata (UTC+5:30) is 03:30 UTC.
    expect(zonedInstant('2026-12-01', '09:00', 'Asia/Kolkata')).toBe('2026-12-01T03:30:00.000Z');
    // 09:00 UTC stays 09:00 UTC.
    expect(zonedInstant('2026-12-01', '09:00', 'UTC')).toBe('2026-12-01T09:00:00.000Z');
  });

  it('handles a zone west of UTC', () => {
    // 09:00 in New York (UTC-5 in December) is 14:00 UTC.
    expect(zonedInstant('2026-12-01', '09:00', 'America/New_York')).toBe('2026-12-01T14:00:00.000Z');
  });

  it('throws on invalid inputs instead of storing Invalid Date', () => {
    expect(() => zonedInstant('2026-12-01', '99:99', 'UTC')).toThrow();
    expect(() => zonedInstant('nope', '09:00', 'UTC')).toThrow();
  });
});

describe('parseAvailability', () => {
  it('keeps valid days, dedupes and sorts slots', () => {
    const out = parseAvailability({ mon: ['10:00', '09:00', '10:00'], fri: ['16:30'] });
    expect(out).toEqual({ mon: ['09:00', '10:00'], fri: ['16:30'] });
  });

  it('drops empty days and ignores unknown keys', () => {
    const out = parseAvailability({ tue: [], mon: ['09:00'], bogus: ['09:00'] } as never);
    expect(out).toEqual({ mon: ['09:00'] });
  });

  it('rejects malformed slot values', () => {
    expect(() => parseAvailability({ mon: ['9am'] })).toThrow();
    expect(() => parseAvailability('nope')).toThrow();
  });

  it('accepts an empty object (no schedule published)', () => {
    expect(parseAvailability({})).toEqual({});
  });
});

describe('slotsForDate', () => {
  const availability = parseAvailability({ wed: ['09:00', '10:00'] });

  it('returns the slots for the weekday of the date', () => {
    // 2026-12-02 is a Wednesday.
    expect(slotsForDate(availability, '2026-12-02')).toEqual(['09:00', '10:00']);
  });

  it('returns null when the doctor does not work that day', () => {
    expect(slotsForDate(availability, '2026-12-01')).toBeNull(); // Tuesday
  });

  it('returns null for an invalid date', () => {
    expect(slotsForDate(availability, 'garbage')).toBeNull();
  });
});

describe('withPriority (booking order inside a time slot)', () => {
  it('numbers appointments in booking order within each slot', () => {
    const rows = [
      { scheduled_for: '2026-12-01T09:00:00.000Z', created_at: '2026-11-20T10:00:00.000Z', id: 'c' },
      { scheduled_for: '2026-12-01T09:00:00.000Z', created_at: '2026-11-18T10:00:00.000Z', id: 'a' },
      { scheduled_for: '2026-12-01T09:00:00.000Z', created_at: '2026-11-19T10:00:00.000Z', id: 'b' },
      { scheduled_for: '2026-12-01T10:00:00.000Z', created_at: '2026-11-21T10:00:00.000Z', id: 'd' },
    ];
    const out = withPriority(rows);
    const byId = new Map(out.map((r) => [r.id, r]));
    expect(byId.get('a')).toMatchObject({ priority: 1, slotCount: 3 });
    expect(byId.get('b')).toMatchObject({ priority: 2, slotCount: 3 });
    expect(byId.get('c')).toMatchObject({ priority: 3, slotCount: 3 });
    expect(byId.get('d')).toMatchObject({ priority: 1, slotCount: 1 });
  });

  it('preserves the caller ordering of the output array', () => {
    const rows = [
      { scheduled_for: '2026-12-01T10:00:00.000Z', created_at: '2026-11-21T10:00:00.000Z', id: 'late' },
      { scheduled_for: '2026-12-01T09:00:00.000Z', created_at: '2026-11-20T10:00:00.000Z', id: 'early' },
    ];
    expect(withPriority(rows).map((r) => r.id)).toEqual(['late', 'early']);
  });

  it('does not mutate the input', () => {
    const rows = [
      { scheduled_for: '2026-12-01T09:00:00.000Z', created_at: '2026-11-20T10:00:00.000Z', id: 'a' },
    ];
    const before = JSON.stringify(rows);
    withPriority(rows);
    expect(JSON.stringify(rows)).toBe(before);
  });

  it('handles an empty list', () => {
    expect(withPriority([])).toEqual([]);
  });
});

describe('appointmentRetentionCutoff', () => {
  it('is exactly one month before now', () => {
    const now = Date.parse('2026-12-01T12:00:00.000Z');
    expect(appointmentRetentionCutoff(now)).toBe(new Date(now - APPOINTMENT_RETENTION_MS).toISOString());
    expect(APPOINTMENT_RETENTION_MS).toBe(30 * 24 * 3_600_000);
  });

  it('moves with the clock', () => {
    expect(appointmentRetentionCutoff(Date.now() + 86_400_000)).not.toBe(appointmentRetentionCutoff());
  });
});

describe('DAY_KEYS', () => {
  it('is mon..sun in order', () => {
    expect([...DAY_KEYS]).toEqual(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
  });
});
