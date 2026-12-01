import type { Request, Response, NextFunction } from 'express';
import type { User } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { errors } from '../lib/errors.js';
import { verifyDoctorSession, type DoctorSession } from '../services/doctorCredentials.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
      /** Signed doctor login (CSV credentials — no Supabase Auth account). */
      doctor?: DoctorSession;
      /**
       * Invite capability from an emailed assessment link, set by
       * `requireAuthOrInvite` when the request carries one (header, body,
       * or query). The token itself is the credential: routes resolve the
       * assessment through its appointment instead of a session, so one
       * link runs one assessment with no sign-in — on any browser.
       */
      inviteToken?: string;
    }
  }
}

/**
 * requireAuth — verifies the Supabase access token sent by the frontend.
 *
 * The frontend sends `Authorization: Bearer <access_token>`. We verify it
 * against Supabase Auth on every request; we never trust client-supplied
 * user ids. The authenticated user id becomes `req.user.id`, and every
 * downstream query must filter by it.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw errors.unauthorized();

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) throw errors.sessionExpired();

    req.user = data.user;
    next();
  } catch (e) {
    next(e);
  }
}

/**
 * requireDoctor — verifies the signed doctor-login token.
 *
 * Doctors are credential rows in a CSV (they have no Supabase Auth
 * account), so their "Bearer" token is an HMAC-signed payload minted by
 * POST /api/doctors/login. A bad or expired signature is a plain 401; the
 * practice/doctor identity comes from the signed payload, never the body.
 */
export function requireDoctor(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const session = token ? verifyDoctorSession(token) : null;
    if (!session) throw errors.unauthorized();
    req.doctor = session;
    next();
  } catch (e) {
    next(e);
  }
}

/**
 * The invite token this request carries, if any: `x-invite-token` header
 * first (used by every invite-mode API call), then the JSON body (the
 * start-conversation call sends it there), then `?invite=` / `?inviteToken=`
 * for plain links. Empty values are ignored.
 */
function inviteTokenFrom(req: Request): string | undefined {
  const header = req.headers['x-invite-token'];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  if (fromHeader) return fromHeader;

  const body = req.body as { inviteToken?: unknown } | undefined;
  if (body && typeof body.inviteToken === 'string' && body.inviteToken) {
    return body.inviteToken;
  }

  const query = req.query as { invite?: unknown; inviteToken?: unknown };
  if (typeof query.invite === 'string' && query.invite) return query.invite;
  if (typeof query.inviteToken === 'string' && query.inviteToken) return query.inviteToken;
  return undefined;
}

/**
 * requireAuthOrInvite — session OR invite capability.
 *
 * An emailed assessment link is a capability credential: when the request
 * presents an invite token it is accepted as-is (`req.inviteToken`), and the
 * route proves the token maps to the appointment that owns the assessment
 * before touching any data — no Supabase sign-in required for the patient,
 * and one link can only ever reach its own one assessment (same result in
 * every browser).
 *
 * Without a token this is exactly `requireAuth`, so regular app traffic is
 * unchanged. Runs BEFORE body validation, so `inviteToken` in the body is
 * readable here.
 */
export async function requireAuthOrInvite(req: Request, res: Response, next: NextFunction) {
  try {
    const inviteToken = inviteTokenFrom(req);
    if (inviteToken) {
      req.inviteToken = inviteToken;
      next();
      return;
    }
    await requireAuth(req, res, next);
  } catch (e) {
    next(e);
  }
}
