import { z } from 'zod';
import { config } from '../config.js';
import { errors, isAppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { complete, type ChatMessage } from './groq.js';
import { chatTurnSchema, parseModelJson } from './schemas.js';

/**
 * One interview turn with a single automatic retry.
 *
 * Live testing showed two recurring, transient failure modes that surfaced to
 * the user as "your message was saved, but the assistant has not replied":
 *
 *  1. the model occasionally emits JSON that fails validation
 *     (Groq 400 json_validate_failed, or output truncated by the token
 *     budget mid-object), and
 *  2. short upstream hiccups (429/5xx/timeout) from the provider.
 *
 * Both are retried once with a fresh call — a fresh sample with slightly
 * different temperature usually parses, and one backoff clears most rate
 * limits. Non-transient failures (bad config, unavailable key) are thrown
 * immediately: retrying those only delays the error.
 */
const RETRYABLE_CODES = new Set(['upstream_error', 'upstream_timeout', 'rate_limited']);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runChatTurn(messages: ChatMessage[]): Promise<z.infer<typeof chatTurnSchema>> {
  let lastError: unknown = errors.upstream('The AI service');

  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      // Rate limits need a real breather; everything else just needs a new sample.
      const backoff = isAppError(lastError) && lastError.code === 'rate_limited' ? 2500 : 800;
      await sleep(backoff);
    }
    try {
      const text = await complete(messages, {
        temperature: attempt === 0 ? 0.4 : 0.3,
        // Interview turns carry a growing askedQuestions list inside the
        // state JSON; the default budget could truncate it mid-object and
        // fail validation. Ask for headroom (never above the hard 4096 cap).
        maxTokens: Math.min(4096, config.groq.maxOutputTokens * 2),
      });
      try {
        return parseModelJson(text, chatTurnSchema);
      } catch (e) {
        // Malformed model output: do NOT persist a fabricated reply — retry once.
        logger.warn('ai_malformed_output', {
          attempt,
          reason: e instanceof Error ? e.message : 'unknown',
        });
        lastError = errors.upstream('The AI service');
      }
    } catch (e) {
      if (!isAppError(e) || !RETRYABLE_CODES.has(e.code)) throw e;
      logger.warn('ai_turn_retry', { attempt, code: e.code });
      lastError = e;
    }
  }

  throw lastError;
}
