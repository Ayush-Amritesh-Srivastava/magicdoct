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
