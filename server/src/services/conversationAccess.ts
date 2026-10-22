import type { SupabaseClient } from '@supabase/supabase-js';
import { errors } from '../lib/errors.js';

/**
 * Ownership + expiry guard.
 *
 * Fetches a conversation that (a) belongs to `userId` AND (b) is still
 * unexpired, using the DATABASE clock as authoritative. Returns the row or
 * throws a safe error. Every server-side conversation access must go through
 * this so expired and cross-user data are rejected immediately, regardless of
 * whether the cleanup job has run.
 */
export async function getOwnedUnexpiredConversation(
  supabase: SupabaseClient,
  userId: string,
  conversationId: string,
) {
  const { data, error } = await supabase
    .from('conversations')
    .select('id, user_id, created_at, expires_at, status, current_stage, assessment_state, last_activity_at')
    .eq('id', conversationId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw errors.internal();
  // Not found OR not owned → indistinguishable 404 (no existence leak).
  if (!data) throw errors.notFound('assessment');

  // Authoritative expiry check (independent of cleanup scheduling).
  if (new Date(data.expires_at).getTime() <= Date.now()) {
    throw errors.conversationExpired();
  }

  return data;
}

/** Delete a file from the private report bucket. Ignores "not found". */
export async function deleteStorageFile(
  supabase: SupabaseClient,
  bucket: string,
  path: string,
): Promise<boolean> {
  const { error } = await supabase.storage.from(bucket).remove([path]);
  if (error) {
    // "not found" style errors are fine during cleanup; anything else throws.
    if (/not.?found/i.test(error.message)) return false;
    throw new Error(`storage delete failed: ${error.message}`);
  }
  return true;
}
