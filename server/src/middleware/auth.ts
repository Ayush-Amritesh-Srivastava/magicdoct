import type { Request, Response, NextFunction } from 'express';
import type { User } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { errors } from '../lib/errors.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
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
