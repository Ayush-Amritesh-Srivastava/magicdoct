import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { signDoctorSession } from '../src/services/doctorCredentials.js';
import { attachmentCountOf } from '../src/routes/doctors.js';

const app = createApp();

/** A session signed the way POST /api/doctors/login mints one. */
const doctorToken = signDoctorSession({
  practiceId: 'practice-1',
  doctorId: 'DOC-TEST01',
  rowId: 'row-1',
  name: 'Dr. Test',
  practiceName: 'Test Clinic',
});

/** A syntactically valid appointment id (ownership is checked after this). */
const VALID_UUID = '5a3c3221-bdd1-4893-8564-4e4877385cee';

const endpoints = [
  `/api/doctors/appointments/${VALID_UUID}/conversation`,
  `/api/doctors/appointments/${VALID_UUID}/report`,
] as const;

describe('doctor viewer endpoints (transcript + report)', () => {
  it.each(endpoints)('GET %s requires a doctor session', async (path) => {
    const res = await request(app).get(path);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it.each(endpoints)('GET %s rejects a tampered doctor token', async (path) => {
    const res = await request(app).get(path).set('Authorization', `Bearer ${doctorToken}x`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  // The id format is checked BEFORE any lookup, so a malformed id can never
  // reach the database — this stays safe with live env vars present.
  it.each(endpoints)('GET %s 404s a malformed appointment id', async (path) => {
    const malformed = path.replace(VALID_UUID, 'not-a-uuid');
    const res = await request(app).get(malformed).set('Authorization', `Bearer ${doctorToken}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
    expect(res.body.error.message).toMatch(/appointment/i);
  });
});

describe('attachmentCountOf', () => {
  it('counts attachments in the assessment state', () => {
    expect(attachmentCountOf({ attachments: [{ id: 'a' }] })).toBe(1);
    expect(attachmentCountOf({ attachments: [{ id: 'a' }, { id: 'b' }] })).toBe(2);
  });

  it('is zero when there are none, no state, or a malformed state', () => {
    expect(attachmentCountOf({ attachments: [] })).toBe(0);
    expect(attachmentCountOf({})).toBe(0);
    expect(attachmentCountOf(null)).toBe(0);
    expect(attachmentCountOf({ attachments: 'nope' })).toBe(0);
  });
});
