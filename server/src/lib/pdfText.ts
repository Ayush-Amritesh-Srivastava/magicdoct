import { logger } from './logger.js'

/**
 * PDF text extraction for uploaded test reports (Phase 14).
 *
 * Uses pdf-parse (pdfjs-backed) to pull the embedded text of a PDF so the AI
 * can base its assessment on the user's actual lab values. Best-effort: any
 * failure (encrypted/scanned/image-only PDF, timeout, crash) returns null and
 * the flow continues — the interview just references the report's existence.
 *
 * Privacy: extraction is in-process; no text leaves the server except as part
 * of the normal AI turn (same as typed answers). No third-party service.
 */

/** Hard cap so a pathological PDF cannot balloon the AI context. */
const MAX_EXTRACT_CHARS = 6000

export async function extractPdfText(buffer: Buffer): Promise<string | null> {
  let parser: { getText: () => Promise<{ text?: string }>; destroy: () => Promise<void> } | null = null
  try {
    const { PDFParse } = await import('pdf-parse')
    parser = new PDFParse({ data: new Uint8Array(buffer) })
    const result = await parser.getText()
    const text = (result.text ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim()
    if (!text) return null
    return text.length > MAX_EXTRACT_CHARS ? `${text.slice(0, MAX_EXTRACT_CHARS)}\n[truncated]` : text
  } catch (e) {
    logger.warn('pdf_text_extract_failed', { reason: e instanceof Error ? e.message : 'unknown' })
    return null
  } finally {
    try {
      await parser?.destroy()
    } catch {
      // best-effort teardown
    }
  }
}
