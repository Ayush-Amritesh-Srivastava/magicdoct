import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { errors } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const accountRouter = Router();

/**
 * DELETE /api/account — full account deletion.
 *
 * Deletes the Supabase Auth user. All application rows (profiles,
 * conversations, messages, reports) are removed automatically through
 * ON DELETE CASCADE foreign keys. Verified by re-checking the JWT first.
 */
accountRouter.delete('/account', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const supabase = getSupabaseAdmin();

    const { error } = await supabase.auth.admin.deleteUser(userId);
    if (error) {
      logger.error('account_delete_failed', { userId, reason: error.message });
      throw errors.internal();
    }

    logger.info('account_deleted', { userId });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});
