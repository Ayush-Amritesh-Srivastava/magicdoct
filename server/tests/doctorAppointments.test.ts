import { describe, it, expect } from 'vitest';
import { sortSchedule } from '../src/routes/doctors.js';

const NOW = Date.parse('2026-11-30T12:00:00.000Z');

const at = (iso: string) => ({ scheduled_for: iso, id: iso });

describe('sortSchedule (doctor schedule ordering)', () => {
  it('puts the nearest upcoming visit first, then farther ones ascending', () => {
    const rows = [
      at('2026-12-05T10:00:00.000Z'),
      at('2026-11-30T13:00:00.000Z'),
      at('2026-11-30T12:30:00.000Z'),
    ];
    const sorted = sortSchedule(rows, NOW);
    expect(sorted.map((r) => r.scheduled_for)).toEqual([
      '2026-11-30T12:30:00.000Z',
      '2026-11-30T13:00:00.000Z',
      '2026-12-05T10:00:00.000Z',
    ]);
  });

  it('keeps past visits below upcoming ones, most recent first', () => {
    const rows = [
      at('2026-11-01T09:00:00.000Z'), // old
      at('2026-11-29T09:00:00.000Z'), // recent past
      at('2026-12-01T09:00:00.000Z'), // upcoming
    ];
    const sorted = sortSchedule(rows, NOW);
    expect(sorted.map((r) => r.scheduled_for)).toEqual([
      '2026-12-01T09:00:00.000Z',
      '2026-11-29T09:00:00.000Z',
      '2026-11-01T09:00:00.000Z',
    ]);
  });

  it('treats a visit exactly now as upcoming', () => {
    const sorted = sortSchedule([at('2026-11-30T12:00:00.000Z'), at('2026-11-29T12:00:00.000Z')], NOW);
    expect(sorted[0].scheduled_for).toBe('2026-11-30T12:00:00.000Z');
  });

  it('handles all-past, all-upcoming and empty lists', () => {
    expect(sortSchedule([], NOW)).toEqual([]);
    const allPast = sortSchedule([at('2026-11-01T00:00:00.000Z'), at('2026-11-02T00:00:00.000Z')], NOW);
    expect(allPast.map((r) => r.scheduled_for)).toEqual([
      '2026-11-02T00:00:00.000Z',
      '2026-11-01T00:00:00.000Z',
    ]);
    const allAhead = sortSchedule([at('2026-12-05T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')], NOW);
    expect(allAhead.map((r) => r.scheduled_for)).toEqual([
      '2026-12-01T00:00:00.000Z',
      '2026-12-05T00:00:00.000Z',
    ]);
  });

  it('does not mutate the input array', () => {
    const rows = [at('2026-12-05T00:00:00.000Z'), at('2026-12-01T00:00:00.000Z')];
    const before = [...rows];
    sortSchedule(rows, NOW);
    expect(rows).toEqual(before);
  });
});
