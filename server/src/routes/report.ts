import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { getSupabaseAdmin } from '../lib/supabaseAdmin.js'
import { errors } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { isGroqConfigured } from '../ai/groq.js'
import { generateAndStoreReport, getReportRow } from '../services/reportGenerate.js'
import * as db from '../db/conversations.js'

export const reportRouter = Router()

/**
 * POST /api/report/generate
 *
 * Generates a structured report from the transcript, validates it (Zod),
 * uploads a PDF to PRIVATE storage, and persists the report row. Refuses if
 * the AI or storage step fails — no fabricated reports.
 */
reportRouter.post('/report/generate', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id
    const conversationId = (req.body as { conversationId?: string })?.conversationId
    if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) {
      throw errors.validation('A valid conversationId is required.')
    }
    if (!isGroqConfigured()) throw errors.aiUnavailable()

    const supabase = getSupabaseAdmin()
    const row = await generateAndStoreReport(supabase, userId, conversationId)
    res.json({ reportId: row.id, expiresAt: row.expires_at, report: row.report_data })
  } catch (e) {
    next(e)
  }
})

/** GET /api/report/:conversationId — fetch a report (owner + unexpired). */
reportRouter.get('/report/:conversationId', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id
    const rawId = req.params.conversationId
    const conversationId = Array.isArray(rawId) ? rawId[0] : rawId
    if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) throw errors.notFound('report')

    const supabase = getSupabaseAdmin()
    const conversation = await db.getOwnedUnexpiredConversation(supabase, userId, conversationId)
    const row = await getReportRow(supabase, userId, conversationId)
    if (!row) throw errors.notFound('report')

    res.json({
      reportId: row.id,
      conversationId,
      createdAt: row.created_at,
      expiresAt: conversation.expires_at,
      report: row.report_data,
    })
  } catch (e) {
    next(e)
  }
})

/**
 * GET /api/report/:conversationId/pdf — authorized PDF download.
 * Verifies ownership + expiry, then returns a short-lived signed URL to the
 * private object. The URL validity never extends past the retention window.
 */
reportRouter.get('/report/:conversationId/pdf', requireAuth, async (req, res, next) => {
  try {
    const userId = req.user!.id
    const rawId = req.params.conversationId
    const conversationId = Array.isArray(rawId) ? rawId[0] : rawId
    if (!conversationId || !/^[0-9a-f-]{36}$/i.test(conversationId)) throw errors.notFound('report')

    const supabase = getSupabaseAdmin()
    const conversation = await db.getOwnedUnexpiredConversation(supabase, userId, conversationId)
    const row = await getReportRow(supabase, userId, conversationId)
    if (!row?.storage_path) throw errors.notFound('report')

    const remainingSec = Math.floor((new Date(conversation.expires_at).getTime() - Date.now()) / 1000)
    const ttl = Math.max(60, Math.min(300, remainingSec))

    const { data: signed, error } = await supabase.storage
      .from('report-pdfs')
      .createSignedUrl(row.storage_path, ttl)
    if (error || !signed?.signedUrl) {
      logger.warn('pdf_signed_url_failed', { reason: error?.message ?? 'unknown' })
      throw errors.internal()
    }

    res.json({ url: signed.signedUrl, expiresInSec: ttl, expiresAt: conversation.expires_at })
  } catch (e) {
    next(e)
  }
})
