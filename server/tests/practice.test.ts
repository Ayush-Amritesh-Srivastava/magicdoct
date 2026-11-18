import { describe, it, expect } from 'vitest';
import {
  doctorRows,
  doctorsUpdateSchema,
  isMissingTable,
  isValidTimeZone,
  practiceRow,
  practiceSchema,
  type PracticeInput,
} from '../src/routes/account.js';

const valid: PracticeInput = {
  name: 'Sunrise Clinic',
  doctors: [{ name: 'Dr. A. Sharma' }],
  addressLine1: '12 MG Road',
  addressLine2: 'Second floor',
  city: 'New Delhi',
  postalCode: '110017',
  country: 'India',
  phone: '+91 98110 00000',
  timezone: 'Asia/Kolkata',
};

describe('practiceSchema', () => {
  it('accepts a complete practice payload', () => {
    const result = practiceSchema.safeParse(valid);
    expect(result.success).toBe(true);
    expect(result.success && result.data).toEqual(valid);
  });

  it('accepts the minimum payload — optional fields may be omitted', () => {
    const { addressLine2: _a, phone: _p, timezone: _t, ...required } = valid;
    const result = practiceSchema.safeParse(required);
    expect(result.success).toBe(true);
  });

  it('trims whitespace around every value', () => {
    const result = practiceSchema.safeParse({ ...valid, name: '  Sunrise Clinic  ', city: ' New Delhi ' });
    expect(result.success && result.data.name).toBe('Sunrise Clinic');
    expect(result.success && result.data.city).toBe('New Delhi');
  });

  it('rejects whitespace-only required fields (trim runs before the length check)', () => {
    for (const key of ['name', 'addressLine1', 'city', 'postalCode', 'country'] as const) {
      const result = practiceSchema.safeParse({ ...valid, [key]: '   ' });
      expect(result.success, `${key} should not accept whitespace`).toBe(false);
    }
  });

  it('requires at least one doctor', () => {
    expect(practiceSchema.safeParse({ ...valid, doctors: [] }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, doctors: [{ name: 'Dr. A. Sharma' }] }).success).toBe(true);
  });

  it('rejects a whitespace-only or over-long doctor name', () => {
    expect(practiceSchema.safeParse({ ...valid, doctors: [{ name: '   ' }] }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, doctors: [{ name: 'x'.repeat(121) }] }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, doctors: [{ name: 'x'.repeat(120) }] }).success).toBe(true);
  });

  it('keeps the doctor list within the 50-entry cap', () => {
    const many = Array.from({ length: 51 }, (_, i) => ({ name: `Dr. ${i}` }));
    expect(practiceSchema.safeParse({ ...valid, doctors: many }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, doctors: many.slice(0, 50) }).success).toBe(true);
  });

  it('rejects a missing required field', () => {
    const { name: _name, ...withoutName } = valid;
    expect(practiceSchema.safeParse(withoutName).success).toBe(false);
  });

  it('enforces the same length caps as the migration CHECK constraints', () => {
    expect(practiceSchema.safeParse({ ...valid, name: 'x'.repeat(121) }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, name: 'x'.repeat(120) }).success).toBe(true);
    expect(practiceSchema.safeParse({ ...valid, postalCode: '1'.repeat(21) }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, addressLine1: 'x'.repeat(161) }).success).toBe(false);
  });

  it('rejects an unknown timezone', () => {
    expect(practiceSchema.safeParse({ ...valid, timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, timezone: 'Asia/Kolkata' }).success).toBe(true);
  });

  it('leaves an empty optional field alone rather than failing', () => {
    expect(practiceSchema.safeParse({ ...valid, addressLine2: '', phone: '' }).success).toBe(true);
  });

  it('does not accept non-string values', () => {
    expect(practiceSchema.safeParse({ ...valid, name: 123 }).success).toBe(false);
    expect(practiceSchema.safeParse({ ...valid, city: null }).success).toBe(false);
  });
});

describe('isValidTimeZone', () => {
  it('accepts IANA zones', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
  });

  it('rejects nonsense', () => {
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});

describe('isMissingTable', () => {
  it('recognises the "table does not exist" codes from PostgREST and Postgres', () => {
    expect(isMissingTable('PGRST205')).toBe(true);
    expect(isMissingTable('42P01')).toBe(true);
  });

  it('does not mislabel other failures', () => {
    expect(isMissingTable('23505')).toBe(false);
    expect(isMissingTable('23514')).toBe(false);
    expect(isMissingTable('42501')).toBe(false);
    expect(isMissingTable(undefined)).toBe(false);
  });
});

describe('practiceRow', () => {
  it('maps the camelCase form onto the snake_case columns', () => {
    expect(practiceRow('user-1', valid)).toEqual({
      user_id: 'user-1',
      name: 'Sunrise Clinic',
      doctor_name: 'Dr. A. Sharma',
      address_line1: '12 MG Road',
      address_line2: 'Second floor',
      city: 'New Delhi',
      postal_code: '110017',
      country: 'India',
      phone: '+91 98110 00000',
      timezone: 'Asia/Kolkata',
    });
  });

  it('stores absent optional fields as NULL, not empty strings', () => {
    const { addressLine2: _a, phone: _p, timezone: _t, ...required } = valid;
    const row = practiceRow('user-1', required);
    expect(row.address_line2).toBeNull();
    expect(row.phone).toBeNull();
  });

  it('defaults the timezone to UTC when the client does not send one', () => {
    const { timezone: _timezone, ...withoutTz } = valid;
    expect(practiceRow('user-1', withoutTz).timezone).toBe('UTC');
  });

  it('takes the owner from the verified session, never from the body', () => {
    const row = practiceRow('session-user', valid);
    expect(row.user_id).toBe('session-user');
    // The insert payload carries no client-controlled id column.
    expect(Object.keys(row)).not.toContain('id');
    expect(Object.keys(row)).not.toContain('created_at');
  });

  it('denormalises the first doctor onto practices.doctor_name', () => {
    const row = practiceRow('user-1', { ...valid, doctors: [{ name: 'Dr. A. Sharma' }, { name: 'Dr. B. Rao' }] });
    expect(row.doctor_name).toBe('Dr. A. Sharma');
  });
});

/**
 * The settings page's doctor-list payload (PUT /api/account/practice/doctors).
 * Shares the doctor rules with practiceSchema so both entry points behave
 * the same way.
 */
describe('doctorsUpdateSchema', () => {
  it('accepts a valid doctor list', () => {
    const result = doctorsUpdateSchema.safeParse({ doctors: [{ name: 'Dr. A. Sharma' }] });
    expect(result.success).toBe(true);
  });

  it('requires at least one doctor — an empty list cannot be booked against', () => {
    expect(doctorsUpdateSchema.safeParse({ doctors: [] }).success).toBe(false);
  });

  it('trims names and rejects whitespace-only ones', () => {
    const trimmed = doctorsUpdateSchema.safeParse({ doctors: [{ name: '  Dr. B. Rao  ' }] });
    expect(trimmed.success && trimmed.data.doctors[0].name).toBe('Dr. B. Rao');
    expect(doctorsUpdateSchema.safeParse({ doctors: [{ name: '   ' }] }).success).toBe(false);
  });

  it('enforces the same caps as the 0007 CHECK constraint and the 50-entry limit', () => {
    expect(doctorsUpdateSchema.safeParse({ doctors: [{ name: 'x'.repeat(121) }] }).success).toBe(false);
    expect(doctorsUpdateSchema.safeParse({ doctors: [{ name: 'x'.repeat(120) }] }).success).toBe(true);

    const many = Array.from({ length: 51 }, (_, i) => ({ name: `Dr. ${i}` }));
    expect(doctorsUpdateSchema.safeParse({ doctors: many }).success).toBe(false);
    expect(doctorsUpdateSchema.safeParse({ doctors: many.slice(0, 50) }).success).toBe(true);
  });

  it('rejects a bare string instead of the { name } wire shape', () => {
    expect(doctorsUpdateSchema.safeParse({ doctors: ['Dr. A. Sharma'] }).success).toBe(false);
  });
});

describe('doctorRows', () => {
  it('maps every doctor onto one row under the inserted practice', () => {
    const input: PracticeInput = { ...valid, doctors: [{ name: 'Dr. A. Sharma' }, { name: 'Dr. B. Rao' }] };
    expect(doctorRows('user-1', 'practice-1', input)).toEqual([
      { user_id: 'user-1', practice_id: 'practice-1', name: 'Dr. A. Sharma' },
      { user_id: 'user-1', practice_id: 'practice-1', name: 'Dr. B. Rao' },
    ]);
  });

  it('stamps the owner and practice id from the session and insert, never the body', () => {
    const rows = doctorRows('session-user', 'inserted-practice', valid);
    for (const row of rows) {
      expect(row.user_id).toBe('session-user');
      expect(row.practice_id).toBe('inserted-practice');
      // No client-controlled id/timestamp columns in the insert payload.
      expect(Object.keys(row)).toEqual(['user_id', 'practice_id', 'name']);
    }
  });
});
