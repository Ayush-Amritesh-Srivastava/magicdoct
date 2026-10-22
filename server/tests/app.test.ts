import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const app = createApp();

describe('GET /api/health', () => {
  it('returns ok with configuration presence flags (no secrets)', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.supabaseConfigured).toBe('boolean');
    expect(typeof res.body.groqConfigured).toBe('boolean');
    // Secrets must never appear in any response body.
    const body = JSON.stringify(res.body);
    expect(body).not.toMatch(/gsk_/);
    expect(body).not.toMatch(/service.?role/i);
  });

  it('sets Cache-Control: no-store on API responses', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('API error conventions', () => {
  it('returns structured 404 for unknown endpoints', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: 'not_found', message: 'Unknown API endpoint.' },
    });
  });

  it('rejects malformed JSON bodies with a safe 400', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{ not json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
  });

  it('does not leak stack traces', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.ts:/);
  });
});
