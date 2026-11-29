import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * In-memory stand-in for the private `doctor-credentials` bucket: the
 * service only ever calls storage.from(bucket).download/upload.
 */
const storage = new Map<string, string>();

vi.mock('../src/lib/supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({
    storage: {
      from: () => ({
        download: async (path: string) =>
          storage.has(path)
            ? { data: { text: async () => storage.get(path) ?? '' }, error: null }
            : { data: null, error: { message: 'Object not found' } },
        upload: async (path: string, body: string) => {
          storage.set(path, String(body));
          return { error: null };
        },
      }),
    },
  }),
}));

import {
  addCredential,
  csvEscape,
  generateDoctorId,
  generatePassword,
  listCredentials,
  parseCsv,
  removeCredential,
  signDoctorSession,
  verifyCredentials,
  verifyDoctorSession,
} from '../src/services/doctorCredentials.js';

beforeEach(() => {
  storage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CSV primitives', () => {
  it('leaves plain values alone and quotes commas, quotes and newlines', () => {
    expect(csvEscape('Dr. A. Sharma')).toBe('Dr. A. Sharma');
    expect(csvEscape('Sharma, A.')).toBe('"Sharma, A."');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('line\nbreak')).toBe('"line\nbreak"');
  });

  it('round-trips rows through escape + parse', () => {
    const rows = [
      ['practice_id', 'row_id', 'doctor_id', 'name', 'password', 'created_at'],
      ['p-1', 'r-1', 'DOC-A7K2M9', 'Dr. Ramesh, "MD"', 'ab,cd"ef', '2026-01-01T00:00:00.000Z'],
      ['p-1', 'r-2', 'DOC-B2N4TP', 'Dr. Priya\nNair', 'zz12yy34', '2026-01-02T00:00:00.000Z'],
    ];
    const text = `${rows.map((r) => r.map(csvEscape).join(',')).join('\n')}\n`;
    expect(parseCsv(text)).toEqual(rows);
  });

  it('handles CRLF line endings and a missing trailing newline', () => {
    expect(parseCsv('a,b\r\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseCsv('a,b\n')).toEqual([['a', 'b']]);
  });
});

describe('id + password generation', () => {
  it('produces DOC-XXXXXX ids without confusable characters', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateDoctorId()).toMatch(/^DOC-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    }
  });

  it('produces 8-character passwords that always contain a digit', () => {
    for (let i = 0; i < 200; i++) {
      const password = generatePassword();
      expect(password).toHaveLength(8);
      expect(password).toMatch(/[0-9]/);
    }
  });

  it('actually varies between calls', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateDoctorId()));
    expect(ids.size).toBeGreaterThan(1);
  });
});

describe('credentials storage', () => {
  it('adds a credential and reads it back through verifyCredentials', async () => {
    const created = await addCredential({ practiceId: 'p-1', rowId: 'r-1', name: 'Dr. A. Sharma' });

    expect(created.doctorId).toMatch(/^DOC-/);
    expect(created.password).toHaveLength(8);
    expect(created.practiceId).toBe('p-1');
    expect(storage.get('doctor-credentials.csv')).toContain('practice_id,row_id,doctor_id');

    const rows = await listCredentials();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ practiceId: 'p-1', rowId: 'r-1', doctorId: created.doctorId, name: 'Dr. A. Sharma' });

    const match = await verifyCredentials(created.doctorId, created.password);
    expect(match?.rowId).toBe('r-1');
  });

  it('accepts a lower-case id but rejects a wrong password', async () => {
    const created = await addCredential({ practiceId: 'p-1', rowId: 'r-1', name: 'Dr. A. Sharma' });

    expect(await verifyCredentials(created.doctorId.toLowerCase(), created.password)).not.toBeNull();
    expect(await verifyCredentials(created.doctorId, 'not-the-password')).toBeNull();
  });

  it('returns null for an unknown id (same as a wrong password)', async () => {
    await addCredential({ practiceId: 'p-1', rowId: 'r-1', name: 'Dr. A. Sharma' });
    expect(await verifyCredentials('DOC-ZZZZZZ', 'whatever')).toBeNull();
    expect(await verifyCredentials('', '')).toBeNull();
  });

  it('keeps the file empty (and usable) before any doctor exists', async () => {
    expect(await listCredentials()).toEqual([]);
    expect(await verifyCredentials('DOC-A7K2M9', 'password1')).toBeNull();
  });

  it('supports names that break naive CSV (commas and quotes)', async () => {
    const created = await addCredential({ practiceId: 'p-1', rowId: 'r-1', name: 'Dr. Ramesh, "MD"' });
    const rows = await listCredentials();
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Dr. Ramesh, "MD"');
    expect(await verifyCredentials(created.doctorId, created.password)).not.toBeNull();
  });

  it('removes exactly one credential by row id', async () => {
    const a = await addCredential({ practiceId: 'p-1', rowId: 'r-1', name: 'Dr. A' });
    const b = await addCredential({ practiceId: 'p-1', rowId: 'r-2', name: 'Dr. B' });

    await removeCredential(a.rowId);

    const rows = await listCredentials();
    expect(rows.map((r) => r.rowId)).toEqual([b.rowId]);
    expect(await verifyCredentials(a.doctorId, a.password)).toBeNull();
    expect(await verifyCredentials(b.doctorId, b.password)).not.toBeNull();
  });

  it('serialises concurrent adds so no row is lost (lock)', async () => {
    const [a, b, c] = await Promise.all([
      addCredential({ practiceId: 'p-1', rowId: 'r-1', name: 'Dr. A' }),
      addCredential({ practiceId: 'p-1', rowId: 'r-2', name: 'Dr. B' }),
      addCredential({ practiceId: 'p-2', rowId: 'r-3', name: 'Dr. C' }),
    ]);

    const rows = await listCredentials();
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.doctorId)).size).toBe(3);
    // Unique ids even under concurrency.
    expect(new Set([a.doctorId, b.doctorId, c.doctorId]).size).toBe(3);
  });
});

describe('doctor session tokens', () => {
  const payload = {
    practiceId: 'p-1',
    doctorId: 'DOC-A7K2M9',
    name: 'Dr. A. Sharma',
    practiceName: 'Sunrise Clinic',
  };

  it('signs and verifies a token', () => {
    const token = signDoctorSession(payload);
    const session = verifyDoctorSession(token);
    expect(session).toMatchObject(payload);
    expect(session!.exp * 1000).toBeGreaterThan(Date.now());
  });

  it('rejects a tampered payload', () => {
    const token = signDoctorSession(payload);
    const [body, sig] = token.split('.');
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    decoded.doctorId = 'DOC-HACKED';
    const forged = `${Buffer.from(JSON.stringify(decoded)).toString('base64url')}.${sig}`;
    expect(verifyDoctorSession(forged)).toBeNull();
  });

  it('rejects a bad signature, junk, and an empty token', () => {
    const token = signDoctorSession(payload);
    const [body] = token.split('.');
    expect(verifyDoctorSession(`${body}.notasignature`)).toBeNull();
    expect(verifyDoctorSession('garbage')).toBeNull();
    expect(verifyDoctorSession('')).toBeNull();
  });

  it('expires after the configured TTL', () => {
    const token = signDoctorSession(payload);
    expect(verifyDoctorSession(token)).not.toBeNull();

    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 13 * 3_600_000);
    try {
      expect(verifyDoctorSession(token)).toBeNull();
    } finally {
      later.mockRestore();
    }
  });
});
