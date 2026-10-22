import type { SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { config } from '../config.js'
import { errors } from '../lib/errors.js'
import { logger } from '../lib/logger.js'
import { analyzeImage, summarizeReportText } from '../ai/vision.js'
import { extractPdfText } from '../lib/pdfText.js'
import type { AttachmentMeta } from '../ai/schemas.js'

/**
 * Chat attachment handling (Phase 14): photos and test reports.
 *
 * Privacy / retention:
 *   - Bytes go to a PRIVATE storage bucket (chat-attachments) under
 *     {userId}/{conversationId}/{attachmentId}.{ext}. Only the backend
 *     service role can read them; the client gets short-lived signed URLs.
 *   - The path is keyed by conversation, so the 24h cleanup job deletes a
 *     conversation's attachment files alongside its rows and report PDF.
 *   - Analysis is best-effort and English-only (reports are always English).
 */

export type AttachmentKind = AttachmentMeta['kind']

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp'])
const ALLOWED_REPORT_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

/** Magic-byte sniffing — the client-declared mime is never trusted. */
export function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png'
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf'
  return null
}

/** Sanitize a user file name for safe display/storage (no paths, bounded). */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'upload'
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim()
  return cleaned.slice(0, 120) || 'upload'
}

export interface ValidateUploadInput {
  /** Raw base64 (no data: prefix, may contain whitespace). */
  base64: string
  kind: AttachmentKind
  /** Original file name (sanitized). */
  name: string
}

export interface ValidatedUpload {
  buffer: Buffer
  mime: string
  ext: string
  name: string
}

/** Decode + validate an upload. Throws a safe AppError on anything invalid. */
export function validateUpload(input: ValidateUploadInput): ValidatedUpload {
  const clean = input.base64.replace(/\s/g, '')
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
    throw errors.validation('The uploaded file was not valid image data. Please try another photo.')
  }
  const buffer = Buffer.from(clean, 'base64')
  if (buffer.length === 0) throw errors.validation('The uploaded file was empty.')
  if (buffer.length > config.attachments.maxBytes) throw errors.attachmentTooLarge()

  const mime = sniffMime(buffer)
  const allowed = input.kind === 'report' ? ALLOWED_REPORT_MIME : ALLOWED_IMAGE_MIME
  if (!mime || !allowed.has(mime)) {
    throw errors.validation(
      input.kind === 'report'
        ? 'A test report must be an image (JPEG, PNG, WebP) or a PDF.'
        : 'A photo must be an image (JPEG, PNG, or WebP).',
    )
  }
  const ext = EXT_BY_MIME[mime] ?? 'bin'
  return { buffer, mime, ext, name: sanitizeFileName(input.name) }
}

export interface StoreAttachmentInput {
  supabase: SupabaseClient
  userId: string
  conversationId: string
  kind: AttachmentKind
  upload: ValidatedUpload
}

/**
 * Upload the bytes to the private bucket, run best-effort AI analysis, and
 * return the metadata (never throws on analysis failure).
 */
export async function storeAttachment(input: StoreAttachmentInput): Promise<AttachmentMeta> {
  const { supabase, userId, conversationId, kind, upload } = input
  const id = randomUUID()
  const ext = upload.ext
  const storagePath = `${userId}/${conversationId}/${id}.${ext}`

  const { error: uploadErr } = await supabase.storage
    .from(config.attachments.bucket)
    .upload(storagePath, upload.buffer, { contentType: upload.mime, upsert: false })
  if (uploadErr) {
    logger.warn('attachment_upload_failed', { reason: uploadErr.message })
    throw errors.internal()
  }

  // Best-effort AI analysis so the interview/report can reference it.
  //   - Images → vision model describes observable signs / reads report text.
  //   - PDFs  → extract embedded text, then the model summarizes the key
  //             values (English). Scanned/image-only PDFs yield no text; we
  //             fall back to a neutral note (never fabricate lab values).
  let analysis: string | null = null
  if (upload.mime === 'application/pdf') {
    const text = await extractPdfText(upload.buffer)
    if (text) {
      try {
        analysis = await summarizeReportText(text, kind)
      } catch (e) {
        logger.warn('attachment_pdf_summary_failed', { reason: e instanceof Error ? e.message : 'unknown' })
        analysis = null
      }
    } else {
      // No extractable text (likely a scanned PDF). Be explicit, don't invent.
      analysis =
        'The uploaded report is a PDF that appears to be scanned or image-based, so no lab values could be ' +
        'read automatically. Please retype any key values you want considered, or upload a clear photo of the report.'
    }
  } else {
    try {
      analysis = await analyzeImage({
        base64: upload.buffer.toString('base64'),
        mime: upload.mime,
        kind,
      })
    } catch (e) {
      logger.warn('attachment_analysis_failed', { reason: e instanceof Error ? e.message : 'unknown' })
    }
  }

  return {
    id,
    kind,
    name: upload.name,
    storagePath,
    mime: upload.mime,
    analysis,
    clientMessageId: null,
    uploadedAt: new Date().toISOString(),
  }
}

/** Short-lived signed URL so the client can display one attachment. */
export async function signAttachmentUrl(
  supabase: SupabaseClient,
  storagePath: string,
  expiresInSeconds = 900,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(config.attachments.bucket)
    .createSignedUrl(storagePath, expiresInSeconds)
  if (error || !data?.signedUrl) {
    logger.warn('attachment_sign_failed', { reason: error?.message ?? 'no url' })
    throw errors.internal()
  }
  return data.signedUrl
}

/**
 * List stored attachment files for a conversation (used by the 24h cleanup
 * job to delete files whose conversations have expired).
 */
export async function listConversationAttachmentFiles(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<string[]> {
  const prefix = `${userId}/${conversationId}`
  const { data, error } = await supabase.storage
    .from(config.attachments.bucket)
    .list(prefix, { limit: 1000 })
  if (error || !Array.isArray(data)) return []
  return data
    .filter((f) => f && typeof f.name === 'string')
    .map((f) => `${prefix}/${f.name}`)
}

/** Delete a conversation's attachment files (best-effort). Returns count. */
export async function deleteConversationAttachments(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
): Promise<number> {
  const paths = await listConversationAttachmentFiles(supabase, userId, conversationId)
  if (!paths.length) return 0
  const { error } = await supabase.storage.from(config.attachments.bucket).remove(paths)
  if (error) {
    logger.warn('attachment_cleanup_failed', { reason: error.message, count: paths.length })
    return 0
  }
  return paths.length
}
