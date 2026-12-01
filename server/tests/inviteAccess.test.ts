import { describe, it, expect, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { requireAuthOrInvite } from '../src/middleware/auth.js';
import {
  INVITE_TOKEN_RE,
  getConversationForInvite,
  resolveAppointmentForInvite,
} from '../src/lib/inviteAccess.js';
import { AppError } from '../src/lib/errors.js';

/**
 * Invite-link access: the emailed token IS the credential.
 *
 * These tests never touch the database or the network. Two rules keep that
 * true:
 *   - the fake Supabase client records every `from(...)` call, so a test can
 *     assert a malformed token was rejected BEFORE any query;
 *   - endpoint tests only ever send MALFORMED tokens (rejected by the regex
 *     before a lookup) or no token at all — a well-formed unknown token
 *     would legitimately query the real appointments table.
 */

const app = createApp();

/* ---- fake Supabase client ---------------------------------------------- */

interface QueryOutcome {
  data: unknown;
  error?: { message: string } | null;
}

/**
 * Minimal chain stub for `from(table).select(...).eq(...).maybeSingle()`.
 * `outcomes` maps a table to its result; `queries` collects table names in
 * order so tests can prove which lookups ran (and which never did).
 */
function fakeSupabase(
  outcomes: Record<string, QueryOutcome>,
  queries: string[] = [],
): { supabase: SupabaseClient; queries: string[] } {
  const client = {
    from(table: string) {
      queries.push(table);
      const outcome = outcomes[table] ?? { data: null, error: null };
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => outcome,
          }),
        }),
      };
    },
  };
  return { supabase: client as unknown as SupabaseClient, queries };
}

const APPOINTMENT = { id: '11111111-1111-4111-8111-111111111111', user_id: '22222222-2222-4222-8222-222222222222' };
/** A well-formed token (32 URL-safe chars, like every real invite token). */
const WELL_FORMED = 'AbC_0123456789abcdefghijklmnopqrstuv';
const MALFORMED = 'short';

function conversationRow(over: Record<string, unknown> = {}) {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    user_id: APPOINTMENT.user_id,
    appointment_id: APPOINTMENT.id,
    created_at: '2026-11-07T09:00:00.000Z',
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    last_activity_at: '2026-11-07T09:00:00.000Z',
    status: 'active',
    current_stage: 'interview',
    assessment_state: {},
    ...over,
  };
}

async function expectAppError(promise: Promise<unknown>, status: number): Promise<AppError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, 'expected an AppError to be thrown').toBeInstanceOf(AppError);
  const appError = err as AppError;
  expect(appError.status).toBe(status);
  return appError;
}

/* ---- resolveAppointmentForInvite ---------------------------------------- */

describe('resolveAppointmentForInvite', () => {
  it('rejects a malformed token before any database query', async () => {
    const { supabase, queries } = fakeSupabase({
      appointments: { data: APPOINTMENT },
    });

    await expect(resolveAppointmentForInvite(supabase, MALFORMED)).resolves.toBeNull();
    await expect(resolveAppointmentForInvite(supabase, '')).resolves.toBeNull();
    expect(queries).toEqual([]);
  });

  it('maps a token to its appointment (id + booking account)', async () => {
    const { supabase, queries } = fakeSupabase({
      appointments: { data: APPOINTMENT },
    });

    await expect(resolveAppointmentForInvite(supabase, WELL_FORMED)).resolves.toEqual(APPOINTMENT);
    expect(queries).toEqual(['appointments']);
  });

  it('returns null for an unknown-but-well-formed token', async () => {
    const { supabase } = fakeSupabase({ appointments: { data: null } });
    await expect(resolveAppointmentForInvite(supabase, WELL_FORMED)).resolves.toBeNull();
  });

  it('degrades to null on a query error instead of throwing', async () => {
    const { supabase } = fakeSupabase({
      appointments: { data: null, error: { message: 'relation missing' } },
    });
    await expect(resolveAppointmentForInvite(supabase, WELL_FORMED)).resolves.toBeNull();
  });

  it('degrades to null when the client itself throws', async () => {
    const boom = {
      from() {
        throw new Error('offline');
      },
    } as unknown as SupabaseClient;
    await expect(resolveAppointmentForInvite(boom, WELL_FORMED)).resolves.toBeNull();
  });
});

/* ---- getConversationForInvite ------------------------------------------- */

describe('getConversationForInvite', () => {
  it('404s for a dead token without ever looking up a conversation', async () => {
    const { supabase, queries } = fakeSupabase({ appointments: { data: null } });

    const err = await expectAppError(
      getConversationForInvite(supabase, WELL_FORMED, conversationRow().id as string),
      404,
    );
    expect(err.code).toBe('not_found');
    expect(queries).toEqual(['appointments']);
  });

  it('404s when the conversation belongs to a different appointment', async () => {
    const { supabase } = fakeSupabase({
      appointments: { data: APPOINTMENT },
      conversations: { data: conversationRow({ appointment_id: '99999999-9999-4999-8999-999999999999' }) },
    });

    await expectAppError(
      getConversationForInvite(supabase, WELL_FORMED, conversationRow().id as string),
      404,
    );
  });

  it('404s when no conversation is linked yet', async () => {
    const { supabase } = fakeSupabase({
      appointments: { data: APPOINTMENT },
      conversations: { data: null },
    });

    await expectAppError(
      getConversationForInvite(supabase, WELL_FORMED, conversationRow().id as string),
      404,
    );
  });

  it('410s past the retention deadline so a finished link cannot reopen', async () => {
    const { supabase } = fakeSupabase({
      appointments: { data: APPOINTMENT },
      conversations: { data: conversationRow({ expires_at: new Date(Date.now() - 1000).toISOString() }) },
    });

    const err = await expectAppError(
      getConversationForInvite(supabase, WELL_FORMED, conversationRow().id as string),
      410,
    );
    expect(err.code).toBe('conversation_expired');
  });

  it('returns the linked conversation (owner included) when access is proven', async () => {
    const row = conversationRow();
    const { supabase } = fakeSupabase({
      appointments: { data: APPOINTMENT },
      conversations: { data: row },
    });

    await expect(getConversationForInvite(supabase, WELL_FORMED, row.id as string)).resolves.toEqual(row);
  });
});

/* ---- requireAuthOrInvite ------------------------------------------------- */

interface MiddlewareResult {
  next: ReturnType<typeof vi.fn>;
  req: Request;
}

async function runMiddleware(overrides: {
  headers?: Record<string, string>;
  body?: unknown;
  query?: Record<string, string>;
}): Promise<MiddlewareResult> {
  const req = {
    headers: overrides.headers ?? {},
    body: overrides.body,
    query: overrides.query ?? {},
  } as unknown as Request;
  const next = vi.fn() as unknown as NextFunction & ReturnType<typeof vi.fn>;
  await requireAuthOrInvite(req, {} as Response, next);
  return { next, req };
}

describe('requireAuthOrInvite', () => {
  it('accepts the x-invite-token header as the credential (no session needed)', async () => {
    const { next, req } = await runMiddleware({ headers: { 'x-invite-token': WELL_FORMED } });
    expect(req.inviteToken).toBe(WELL_FORMED);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0]).toEqual([]); // next() — no error, no auth attempted
  });

  it('reads the token from the body (start-conversation call)', async () => {
    const { next, req } = await runMiddleware({ body: { inviteToken: WELL_FORMED, forceNew: true } });
    expect(req.inviteToken).toBe(WELL_FORMED);
    expect(next.mock.calls[0]).toEqual([]);
  });

  it('reads the token from ?invite= and ?inviteToken=', async () => {
    const viaInvite = await runMiddleware({ query: { invite: WELL_FORMED } });
    expect(viaInvite.req.inviteToken).toBe(WELL_FORMED);

    const viaParam = await runMiddleware({ query: { inviteToken: WELL_FORMED } });
    expect(viaParam.req.inviteToken).toBe(WELL_FORMED);
  });

  it('prefers the header, and ignores empty values', async () => {
    const { req } = await runMiddleware({
      headers: { 'x-invite-token': 'header-token-aaaaaaaaaaaaaaaaaaaa' },
      body: { inviteToken: 'body-token-bbbbbbbbbbbbbbbbbbbbbb' },
      query: { invite: 'query-token-cccccccccccccccccccc' },
    });
    expect(req.inviteToken).toBe('header-token-aaaaaaaaaaaaaaaaaaaa');

    const empty = await runMiddleware({ headers: { 'x-invite-token': '' }, body: { inviteToken: '' } });
    expect(empty.req.inviteToken).toBeUndefined();
  });

  it('falls back to session auth: 401 when neither a token nor a session exists', async () => {
    const { next, req } = await runMiddleware({});
    expect(req.inviteToken).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(401);
    expect((err as AppError).code).toBe('unauthorized');
  });

  it('forwards a malformed token for the route to reject (it is not this layer\'s job)', async () => {
    // The middleware only carries the credential; shape validation happens in
    // the route's schema / invite resolver, which 400s or 404s without ever
    // querying (covered above).
    const { next, req } = await runMiddleware({ headers: { 'x-invite-token': MALFORMED } });
    expect(req.inviteToken).toBe(MALFORMED);
    expect(next.mock.calls[0]).toEqual([]);
  });
});

/* ---- endpoints: no-login behaviour, no database --------------------------- */

describe('invite endpoints without a session', () => {
  it('POST /api/chat/conversation requires a session or an invite token', async () => {
    const res = await request(app).post('/api/chat/conversation').send({});
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('POST /api/chat/conversation 404s a malformed header token before any query', async () => {
    const res = await request(app)
      .post('/api/chat/conversation')
      .set('x-invite-token', MALFORMED)
      .send({});
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
    expect(res.body.error.message).toContain('assessment');
  });

  it('POST /api/chat/conversation rejects a malformed body token as validation', async () => {
    const res = await request(app).post('/api/chat/conversation').send({ inviteToken: MALFORMED });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
  });

  it('GET /api/chat/conversation/:id/messages requires credentials', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    const res = await request(app).get(`/api/chat/conversation/${id}/messages`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('POST /api/report/generate requires credentials', async () => {
    const res = await request(app).post('/api/report/generate').send({ conversationId: 'x' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('POST /api/report/generate validates the conversationId before the AI check', async () => {
    const res = await request(app)
      .post('/api/report/generate')
      .set('x-invite-token', WELL_FORMED)
      .send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('validation_error');
    expect(res.body.error.message).toContain('conversationId');
  });

  it('GET /api/report/:conversationId requires credentials', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    const res = await request(app).get(`/api/report/${id}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('the invite token stays out of error bodies', async () => {
    const res = await request(app)
      .post('/api/chat/conversation')
      .set('x-invite-token', MALFORMED)
      .send({});
    expect(JSON.stringify(res.body)).not.toContain(MALFORMED);
  });
});

/* ---- shared token shape -------------------------------------------------- */

describe('INVITE_TOKEN_RE', () => {
  it('accepts a real token and rejects everything a patient might typo', () => {
    expect(INVITE_TOKEN_RE.test(WELL_FORMED)).toBe(true);
    for (const bad of ['', MALFORMED, 'x'.repeat(65), '../../etc/passwd', 'has spaces here!!']) {
      expect(INVITE_TOKEN_RE.test(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});
