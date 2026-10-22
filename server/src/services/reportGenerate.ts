import type { SupabaseClient } from '@supabase/supabase-js'
import { complete } from '../ai/groq.js'
import { parseModelJson, healthReportSchema, type HealthReportOutput } from '../ai/schemas.js'
import { buildReportPrompt } from '../ai/reportPrompt.js'
import { buildReportPdf } from './pdf.js'
import { logger } from '../lib/logger.js'
import { errors } from '../lib/errors.js'
import * as db from '../db/conversations.js'

export interface StoredReport {
  id: string
  conversation_id: string
  user_id: string
  created_at: string
  expires_at: string
  storage_path: string | null
  report_data: HealthReportOutput
}

export async function getReportRow(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<StoredReport | null> {
  const { data } = await supabase
    .from('reports')
    .select()
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .maybeSingle()
  return (data as StoredReport) ?? null
}

/**
 * Build, validate, PDF, upload, and persist a report.
 * Idempotent: if a row already exists, returns it instead of duplicating.
 */
export async function generateAndStoreReport(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<StoredReport> {
  const existing = await getReportRow(supabase, userId, conversationId)
  if (existing) return existing

  const conversation = await db.getOwnedUnexpiredConversation(supabase, userId, conversationId)
  const messages = await db.listMessages(supabase, userId, conversationId)

  if (messages.filter((m) => m.role === 'user').length === 0) {
    throw errors.validation('There is not enough information to generate a report yet.')
  }

  let report: HealthReportOutput
  try {
    // Inject attachment analyses into the transcript (same format as the
    // interview) so the report can base conclusions on photos/test reports.
    const state = conversation.assessment_state
    const analysisByMessageId = new Map<string, { kind: string; analysis: string | null }[]>()
    for (const a of Array.isArray(state?.attachments) ? state.attachments : []) {
      if (a.clientMessageId && a.analysis) {
        const list = analysisByMessageId.get(a.clientMessageId) ?? []
        list.push(a)
        analysisByMessageId.set(a.clientMessageId, list)
      }
    }
    const enriched = analysisByMessageId.size
      ? messages.map((m) => {
          const atts = m.client_message_id ? (analysisByMessageId.get(m.client_message_id) ?? []) : []
          const injected = atts
            .map((a) => {
              const label = a.kind === 'report' ? 'test report' : 'photo'
              return `[Attached ${label} — AI-observed (not a diagnosis): ${a.analysis}]`
            })
            .join('\n')
          return injected ? { ...m, content: `${m.content}\n${injected}` } : m
        })
      : messages
    const raw = await complete(buildReportPrompt(enriched, conversation.assessment_state), {
      temperature: 0.3,
      maxTokens: 4000,
    })
    report = parseModelJson(raw, healthReportSchema)
  } catch (e) {
    logger.warn('report_ai_failed', { reason: e instanceof Error ? e.message : 'unknown' })
    throw errors.upstream('The AI service')
  }

  const pdfBytes = await buildReportPdf(report, conversation.expires_at)

  const storagePath = `${userId}/${conversationId}.pdf`
  const { error: uploadErr } = await supabase.storage
    .from('report-pdfs')
    .upload(storagePath, pdfBytes, { contentType: 'application/pdf', upsert: true })
  if (uploadErr) {
    logger.warn('report_pdf_upload_failed', { reason: uploadErr.message })
    throw errors.internal()
  }

  const { data: inserted, error: insertErr } = await supabase
    .from('reports')
    .insert({
      conversation_id: conversationId,
      user_id: userId,
      storage_path: storagePath,
      report_data: report,
    })
    .select()
    .single()
  if (insertErr) {
    try {
      await supabase.storage.from('report-pdfs').remove([storagePath])
    } catch {
      // Best-effort; the cleanup job will also remove orphans.
    }
    if (insertErr.code === '23505') {
      const raced = await getReportRow(supabase, userId, conversationId)
      if (raced) return raced
    }
    throw errors.internal()
  }

  return inserted as StoredReport
}
