import { config } from '../config.js'
import { logger } from '../lib/logger.js'

/**
 * Vision analysis of uploaded photos / test reports (Phase 14).
 *
 * - Uses the configured Groq vision model (GROQ_VISION_MODEL) with an
 *   OpenAI-compatible `image_url` content part (data URL).
 * - Never diagnoses: the model is asked for observable description and,
 *   for test reports, extracted name/value/unit rows only.
 * - Best-effort: on any failure we return null and the flow continues
 *   without analysis (the upload itself never blocks the interview).
 * - The API key never leaves the server.
 */

/** OpenAI-compatible chat-completions endpoint (configurable for gateways/mocks). */
const VISION_URL = `${config.groq.baseUrl}/chat/completions`

const PHOTO_PROMPT =
  'You are assisting a health assessment. Briefly describe what is visible in this photo of a body part or symptom, ' +
  'focusing only on observable signs (e.g. location, size relative to nearby features, color, texture, swelling, ' +
  'rash pattern, wound appearance). Do NOT diagnose. Do NOT invent anything not visible. 2-4 sentences, plain English. ' +
  'If the image is unclear or shows nothing medical, say so.'

const REPORT_PROMPT =
  'You are extracting data from a lab/test report image for a health assessment. List every readable test/result row ' +
  'you can see as "Name: value unit (reference range if shown)". Include any header info (lab name, date, patient ' +
  'name if visible — keep patient-identifying text minimal). Do NOT interpret, diagnose, or invent values. ' +
  'If a value is unreadable, skip it. Plain English, plain list.'

/** Prompt for summarizing already-extracted PDF report text. */
const REPORT_TEXT_PROMPT =
  'You are given the raw text of a lab/test report for a health assessment. List the key test results as ' +
  '"Name: value unit (reference range if shown)". Flag any value that is marked abnormal or outside its reference ' +
  'range, but do NOT diagnose or interpret beyond restating the values. Include the lab name and date if present. ' +
  'Keep patient-identifying text minimal. If the text contains no readable test results, say so explicitly. Plain English.'

export interface VisionInput {
  /** Base64 (no data: prefix) of the image. */
  base64: string
  mime: string
  /** 'photo' → describe signs; 'report' → extract result rows. */
  kind: 'photo' | 'report'
}

interface GroqVisionChoice {
  message?: { content?: string }
}
interface GroqVisionResponse {
  choices?: GroqVisionChoice[]
}

/**
 * Analyze one uploaded image. Returns a short English observation, or null
 * when the model is unavailable, times out, or errors (never throws).
 */
export async function analyzeImage(input: VisionInput): Promise<string | null> {
  if (!config.groq.configured) return null

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.groq.timeoutMs)
  try {
    const res = await fetch(VISION_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${config.groq.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.groq.visionModel,
        temperature: 0.2,
        max_tokens: 600,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: input.kind === 'report' ? REPORT_PROMPT : PHOTO_PROMPT },
              {
                type: 'image_url',
                image_url: { url: `data:${input.mime};base64,${input.base64}` },
              },
            ],
          },
        ],
      }),
    })

    if (!res.ok) {
      logger.warn('vision_http_error', { status: res.status, kind: input.kind })
      return null
    }
    const data = (await res.json()) as GroqVisionResponse
    const text = data.choices?.[0]?.message?.content?.trim()
    return text ? text.slice(0, 2000) : null
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      logger.warn('vision_timeout', { kind: input.kind })
      return null
    }
    logger.warn('vision_failed', { kind: input.kind, reason: e instanceof Error ? e.message : 'unknown' })
    return null
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * Summarize already-extracted PDF report text into a short English list of
 * key values. Uses the configured text model (same Groq account). Best-effort:
 * returns null on any failure (never throws).
 */
export async function summarizeReportText(
  text: string,
  kind: 'photo' | 'report' = 'report',
): Promise<string | null> {
  if (!config.groq.configured) return null

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.groq.timeoutMs)
  try {
    const res = await fetch(VISION_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${config.groq.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.groq.model,
        temperature: 0.2,
        max_tokens: 700,
        messages: [
          {
            role: 'user',
            content: `${REPORT_TEXT_PROMPT}\n\n--- REPORT TEXT ---\n${text}`,
          },
        ],
      }),
    })

    if (!res.ok) {
      logger.warn('report_text_http_error', { status: res.status, kind })
      return null
    }
    const data = (await res.json()) as GroqVisionResponse
    const out = data.choices?.[0]?.message?.content?.trim()
    return out ? out.slice(0, 2000) : null
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      logger.warn('report_text_timeout', { kind })
      return null
    }
    logger.warn('report_text_failed', { kind, reason: e instanceof Error ? e.message : 'unknown' })
    return null
  } finally {
    clearTimeout(timeout)
  }
}
