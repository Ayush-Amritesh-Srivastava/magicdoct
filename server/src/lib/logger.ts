/**
 * Minimal structured logger.
 *
 * Rules (see DEV_CHECKLIST / Phase 16):
 *  - NEVER log symptom text, message content, report contents, or API keys.
 *  - Log events with short machine-readable names + safe metadata only.
 */
type Level = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEYS = [
  'content',
  'message_text',
  'report_data',
  'assessment_state',
  'password',
  'apikey',
  'api_key',
  'authorization',
  'token',
  'access_token',
  'service_role',
  'groq',
];

function sanitize(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    const lower = k.toLowerCase();
    if (SENSITIVE_KEYS.some((s) => lower.includes(s))) {
      out[k] = '[redacted]';
    } else if (v instanceof Error) {
      out[k] = { name: v.name, message: v.message };
    } else {
      out[k] = v;
    }
  }
  return out;
}

function write(level: Level, event: string, meta: Record<string, unknown> = {}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitize(meta),
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (event: string, meta?: Record<string, unknown>) => write('debug', event, meta),
  info: (event: string, meta?: Record<string, unknown>) => write('info', event, meta),
  warn: (event: string, meta?: Record<string, unknown>) => write('warn', event, meta),
  error: (event: string, meta?: Record<string, unknown>) => write('error', event, meta),
};
