import { config } from '../config.js'
import { errors } from '../lib/errors.js'
import { logger } from '../lib/logger.js'

/**
 * Groq chat client (Phase 10).
 *
 * - The API key is read from the environment and NEVER leaves the server.
 * - Model name is configurable (GROQ_MODEL); we do not hard-code one model.
 * - Enforces a timeout and maps provider failures to safe AppErrors.
 */

/** OpenAI-compatible chat-completions endpoint (configurable for gateways/mocks). */
const GROQ_URL = `${config.groq.baseUrl}/chat/completions`

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface GroqOptions {
  temperature?: number
  maxTokens?: number
  /** Abort on timeout. */
  signal?: AbortSignal
}

interface GroqChoice {
  message?: { content?: string }
}
interface GroqResponse {
  choices?: GroqChoice[]
  error?: { message?: string }
}

export function isGroqConfigured(): boolean {
  return config.groq.configured
}

/**
 * Call Groq chat completions. Returns the assistant text.
 * Throws AppError (timeout / upstream / unavailable) — never leaks the key.
 */
export async function complete(messages: ChatMessage[], opts: GroqOptions = {}): Promise<string> {
  if (!config.groq.configured) throw errors.aiUnavailable()

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), config.groq.timeoutMs)
  // Caller-provided signal (e.g. request abort) also cancels.
  const onAbort = () => controller.abort()
  opts.signal?.addEventListener('abort', onAbort)

  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${config.groq.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.groq.model,
        messages,
        temperature: opts.temperature ?? 0.4,
        max_tokens: opts.maxTokens ?? config.groq.maxOutputTokens,
        response_format: { type: 'json_object' },
      }),
    })

    if (!res.ok) {
      // Do not forward the provider's raw body (may include request ids/keys).
      logger.warn('groq_http_error', { status: res.status })
      if (res.status === 401 || res.status === 403) throw errors.upstream('The AI service')
      if (res.status === 404) throw errors.upstream('The configured AI model')
      if (res.status === 429) throw errors.rateLimited()
      // 400 here is almost always the model failing to emit valid JSON for the
      // forced response_format (json_validate_failed) — transient, so treat it
      // like any other upstream failure (safe, retryable message).
      throw errors.upstream('The AI service')
    }

    const data = (await res.json()) as GroqResponse
    const text = data.choices?.[0]?.message?.content
    if (!text) {
      logger.warn('groq_empty_response', {})
      throw errors.upstream('The AI service')
    }
    return text
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      // Distinguish caller-abort from our own timeout.
      if (opts.signal?.aborted) throw e
      throw errors.upstreamTimeout()
    }
    throw e
  } finally {
    clearTimeout(timeout)
    opts.signal?.removeEventListener('abort', onAbort)
  }
}
