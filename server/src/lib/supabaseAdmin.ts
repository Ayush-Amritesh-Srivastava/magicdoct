import { createClient, type SupabaseClient, type RealtimeClientOptions } from '@supabase/supabase-js';
import ws from 'ws';
import { config } from '../config.js';
import { logger } from './logger.js';

let client: SupabaseClient | null = null;

/**
 * Server-side Supabase client using the SERVICE ROLE key.
 *
 * - Bypasses RLS (so every query here MUST verify user_id explicitly).
 * - Used ONLY inside server/ code. Never import this from src/ (frontend).
 * - When Supabase is not configured (fresh clone, no .env), `client` is null
 *   and callers must fail with a clear "not configured" error instead of
 *   pretending to work.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (!config.supabase.configured) {
    throw new Error('Supabase is not configured (SUPABASE_URL / SERVICE_ROLE_KEY missing)');
  }
  if (!client) {
    client = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      // Node.js 20 has no native WebSocket; provide the `ws` implementation so
      // the Realtime client can be constructed. (No realtime channels are used
      // yet, but the client must still initialize without throwing.)
      // Cast: `ws` types its constructor params wider than realtime-js's
      // `WebSocketLikeConstructor` expects (null / mutable array vs. the
      // narrower optional string). The runtime shape is compatible.
      realtime: { transport: ws as unknown as NonNullable<RealtimeClientOptions['transport']> },
    });
  }
  return client;
}

export function isSupabaseConfigured(): boolean {
  return config.supabase.configured;
}

/** Test hook: allow injecting a mock client. */
export function setSupabaseAdminForTesting(mock: SupabaseClient | null): void {
  client = mock;
  logger.debug('supabase_admin_injected', { mock: mock !== null });
}
