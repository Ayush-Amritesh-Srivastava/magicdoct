import 'dotenv/config';
import { z } from 'zod';

/**
 * Server configuration — validated once at startup (fail fast).
 * Secrets are read from the environment only and must never be committed
 * or sent to the browser.
 */
const envSchema = z.object({
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  GROQ_API_KEY: z.string().min(1).optional(),
  GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
  /** OpenAI-compatible endpoint base. Override for gateways or local mocks. */
  GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  SERVER_PORT: z.coerce.number().int().positive().default(3001),
  /** Render/Heroku/Railway set this automatically. */
  PORT: z.coerce.number().int().positive().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(45_000),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().max(4096).default(1024),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_MESSAGES: z.coerce.number().int().positive().default(12),
  CLEANUP_SECRET: z.string().min(16).optional(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Groq vision-capable model for uploaded photos / test reports. */
  GROQ_VISION_MODEL: z.string().min(1).default('qwen/qwen3.8-27b'),
  /** Private storage bucket for chat attachments (photos, test reports). */
  SUPABASE_ATTACHMENTS_BUCKET: z.string().min(1).default('chat-attachments'),
  /** Interview depth: the AI asks at least this many questions (except urgent cases). */
  INTERVIEW_MIN_QUESTIONS: z.coerce.number().int().positive().default(10),
  /** Hard cap — the interview always concludes by this many questions. */
  INTERVIEW_MAX_QUESTIONS: z.coerce.number().int().positive().default(15),
  /** New assessments allowed per account per calendar day (12am to 12am). */
  DAILY_ASSESSMENT_LIMIT: z.coerce.number().int().positive().default(10),
  /**
   * UTC offset (minutes) of the daily "12am to 12am" window.
   * Default 330 = IST (UTC+05:30) — the app's primary audience.
   */
  DAILY_LIMIT_UTC_OFFSET_MINUTES: z.coerce.number().int().min(-840).max(840).default(330),
  /** Raw upload cap (kept under Vercel's ~4.5 MB request-body limit; base64 adds ~37%). */
  MAX_ATTACHMENT_BYTES: z.coerce.number().int().positive().default(3 * 1024 * 1024),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
    .join('\n');
  // Deliberately prints variable names only, never values.
  throw new Error(`Invalid server environment configuration:\n${issues}`);
}

const env = parsed.data;

export const config = {
  port: env.PORT ?? env.SERVER_PORT,
  nodeEnv: env.NODE_ENV,
  isProduction: env.NODE_ENV === 'production',
  supabase: {
    url: env.SUPABASE_URL ?? '',
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    /** True when a real Supabase project is configured (integration mode). */
    get configured(): boolean {
      return Boolean(this.url && this.serviceRoleKey);
    },
  },
  groq: {
    apiKey: env.GROQ_API_KEY ?? '',
    model: env.GROQ_MODEL,
    baseUrl: env.GROQ_BASE_URL,
    /** Vision-capable model used to describe photos and read test reports. */
    visionModel: env.GROQ_VISION_MODEL,
    timeoutMs: env.AI_TIMEOUT_MS,
    maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
    get configured(): boolean {
      return Boolean(this.apiKey);
    },
  },
  attachments: {
    bucket: env.SUPABASE_ATTACHMENTS_BUCKET,
    maxBytes: env.MAX_ATTACHMENT_BYTES,
  },
  interview: {
    minQuestions: env.INTERVIEW_MIN_QUESTIONS,
    maxQuestions: env.INTERVIEW_MAX_QUESTIONS,
  },
  dailyAssessment: {
    limit: env.DAILY_ASSESSMENT_LIMIT,
    utcOffsetMinutes: env.DAILY_LIMIT_UTC_OFFSET_MINUTES,
  },
  rateLimit: {
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    maxMessages: env.RATE_LIMIT_MAX_MESSAGES,
  },
  cleanupSecret: env.CLEANUP_SECRET ?? '',
  /** Fixed retention window for all health data. */
  retentionHours: 24,
} as const;

export type AppConfig = typeof config;
