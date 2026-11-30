import { Router } from 'express'
import { config } from '../config.js'
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js'
import { errors } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { appointmentRetentionCutoff } from '../lib/schedule.js'
import { deleteConversationAttachments } from '../services/attachments.js'

export const cleanupRouter = Router()

/**
 * POST /api/maintenance/cleanup — idempotent cleanup of expired data.
 *
 * Runs in three parts:
 *   1) Storage: delete PDF files whose conversations have expired.
 *   2) Database: call the SECURITY DEFINER function that deletes expired
 *      conversations (messages/reports cascade).
 *   3) Appointments: delete bookings older than one month (their invite
 *      links die with them; linked conversations keep their own deadline).
 *
 * Auth: requires the CLEANUP_SECRET header. This endpoint is designed to be
 * invoked by a scheduler (e.g. Supabase Cron) in a hosted environment; the
 * function itself is also directly runnable in SQL.
 *
 * Idempotent: re-running is safe. Never logs symptom/report content.
 */
cleanupRouter.post('/maintenance/cleanup', async (req, res, next) => {
  try {
    const secret = config.cleanupSecret
    const provided = req.headers['x-cleanup-secret']
    if (!secret || provided !== secret) throw errors.forbidden()

    if (!config.supabase.configured) throw errors.upstream('The database')

    const supabase = getSupabaseAdmin()
    const summary = { deletedFiles: 0, deletedConversations: 0, deletedAppointments: 0, fileErrors: 0 }

    // 0) Collect expired conversations BEFORE deleting rows so we can remove
    //    their chat attachments (photos / test reports) from storage too.
    const { data: expiredConvs, error: convErr } = await supabase
      .from('conversations')
      .select('id, user_id')
      .lte('expires_at', new Date().toISOString())
      .limit(1000)
    if (convErr) {
      logger.warn('cleanup_list_conversations_failed', { reason: convErr.message })
    }

    // 0b) Delete each expired conversation's attachment files (best-effort).
    if (Array.isArray(expiredConvs) && expiredConvs.length) {
      for (const c of expiredConvs as { id: string; user_id: string }[]) {
        try {
          summary.deletedFiles += await deleteConversationAttachments(supabase, c.user_id, c.id)
        } catch (e) {
          summary.fileErrors += 1
          logger.warn('cleanup_attachment_failed', { reason: e instanceof Error ? e.message : 'unknown' })
        }
      }
    }

    // 1) Delete expired report PDFs (list via SECURITY DEFINER function).
    const { data: files, error: listErr } = await supabase.rpc('list_expired_report_files')
    if (listErr) {
      logger.warn('cleanup_list_files_failed', { reason: listErr.message })
    } else if (Array.isArray(files) && files.length) {
      const paths = files
        .map((f: { storage_path: string }) => f.storage_path)
        .filter((p: unknown): p is string => typeof p === 'string' && p.length > 0)
      // Delete in batches to keep requests bounded.
      for (let i = 0; i < paths.length; i += 100) {
        const batch = paths.slice(i, i + 100)
        const { error } = await supabase.storage.from('report-pdfs').remove(batch)
        if (error) {
          summary.fileErrors += batch.length
          logger.warn('cleanup_storage_delete_failed', { reason: error.message, count: batch.length })
        } else {
          summary.deletedFiles += batch.length
        }
      }
      if (paths.length) {
        try {
          await supabase.rpc('record_cleanup_files', { p_deleted_files: summary.deletedFiles })
        } catch {
          // Non-fatal: the count is only for operational monitoring.
        }
      }
    }

    // 2) Delete expired conversations (messages + reports cascade).
    const { data: delData, error: delErr } = await supabase.rpc('cleanup_expired_conversations')
    if (delErr) {
      logger.error('cleanup_db_failed', { reason: delErr.message })
      throw errors.internal()
    }
    const deleted = (delData as { deleted_conversations?: number } | null)?.deleted_conversations ?? 0
    summary.deletedConversations = typeof deleted === 'number' ? deleted : 0

    // 3) Appointments older than one month. The row owns its invite token,
    //    so the patient's emailed link stops working; a conversation already
    //    linked to it keeps its own retention deadline (FK is SET NULL).
    const { data: staleAppointments, error: apptErr } = await supabase
      .from('appointments')
      .select('id')
      .lt('scheduled_for', appointmentRetentionCutoff())
      .limit(1000)
    if (apptErr) {
      logger.warn('cleanup_list_appointments_failed', { reason: apptErr.message })
    } else if (Array.isArray(staleAppointments) && staleAppointments.length) {
      const ids = (staleAppointments as { id: string }[]).map((row) => row.id)
      for (let i = 0; i < ids.length; i += 200) {
        const batch = ids.slice(i, i + 200)
        const { error: delApptErr } = await supabase.from('appointments').delete().in('id', batch)
        if (delApptErr) {
          logger.warn('cleanup_appointments_delete_failed', { reason: delApptErr.message })
        } else {
          summary.deletedAppointments += batch.length
        }
      }
    }

    logger.info('cleanup_completed', {
      deletedFiles: summary.deletedFiles,
      deletedConversations: summary.deletedConversations,
      deletedAppointments: summary.deletedAppointments,
      fileErrors: summary.fileErrors,
    })

    res.json(summary)
  } catch (e) {
    next(e)
  }
})
