import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js';
import { errors } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import {
  getOwnedUnexpiredConversation,
  deleteStorageFile,
} from '../services/conversationAccess.js';

export const conversationsRouter = Router();

const PDF_BUCKET = 'report-pdfs';

/**
 * DELETE /api/conversations/:id — user-initiated deletion before expiry.
 *
 * Removes, in order:
 *   1. the stored PDF (private bucket), if any
 *   2. the report row
 *   3. the conversation (messages cascade-delete)
 *
 * Ownership + expiry are verified first. Failures are surfaced as safe
 * errors; a partial PDF failure is logged but does not block removing the
 * health records (privacy is prioritized over the file).
 */
conversationsRouter.delete('/conversations/:id', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const rawId = req.params.id;
    const conversationId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) throw errors.notFound('assessment');

    const supabase = getSupabaseAdmin();
    // Verifies ownership AND that it is unexpired (404 if not owner).
    const conversation = await getOwnedUnexpiredConversation(supabase, userId, conversationId);

    // 1. Report + PDF
    const { data: report } = await supabase
      .from('reports')
      .select('id, storage_path')
      .eq('conversation_id', conversation.id)
      .eq('user_id', userId)
      .maybeSingle();

    if (report?.storage_path) {
      try {
        await deleteStorageFile(supabase, PDF_BUCKET, report.storage_path);
      } catch (e) {
        // Log minimal detail; continue so health records are still removed.
        logger.warn('conversation_pdf_delete_failed', {
          conversationId,
          reason: e instanceof Error ? e.message : 'unknown',
        });
      }
    }

    if (report) {
      const { error: reportErr } = await supabase
        .from('reports')
        .delete()
        .eq('id', report.id)
        .eq('user_id', userId);
      if (reportErr) throw errors.internal();
    }

    // 2. Conversation (messages cascade via FK).
    const { error: convErr } = await supabase
      .from('conversations')
      .delete()
      .eq('id', conversation.id)
      .eq('user_id', userId);
    if (convErr) throw errors.internal();

    logger.info('conversation_deleted', { conversationId });
    res.status(204).end();
  } catch (e) {
    next(e);
  }
});
