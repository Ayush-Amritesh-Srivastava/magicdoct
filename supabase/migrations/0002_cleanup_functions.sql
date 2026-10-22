-- =============================================================
-- AkiDoct — 0002: retention cleanup + private PDF storage
--
-- Retention model:
--   * Access is blocked immediately at expires_at by the RLS policies
--     and backend checks in 0001 (independent of this job).
--   * This scheduled/ manual job performs PHYSICAL deletion afterwards:
--     expired conversations (cascade → messages, reports) and their
--     stored PDF files (file deletion happens in the backend, which is
--     the only component with storage API access).
--   * Idempotent: re-running is harmless; partial failures can be retried.
-- =============================================================

-- ---------- Private PDF bucket ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-pdfs', 'report-pdfs', false, 10485760, array['application/pdf']::text[])
on conflict (id) do nothing;

-- NO policies grant select/insert to anon or authenticated on this bucket.
-- Only the backend service role can read/write report PDFs.

-- ---------- Operational log (minimal, no health data) ----------
-- Created before the function that writes to it.
create table if not exists public.cleanup_log (
  id bigint generated always as identity primary key,
  deleted_conversations integer not null default 0,
  deleted_files integer not null default 0,
  ran_at timestamptz not null default now(),
  status text not null default 'ok'
);

alter table public.cleanup_log enable row level security;
-- No policies: only the service role can read/write (monitoring via backend).

-- ---------- Physical deletion of expired conversations ----------
-- Deletes every conversation past its fixed 24h deadline; messages and
-- reports disappear through ON DELETE CASCADE. Returns minimal operational
-- counts only (never symptom or report content).
create or replace function public.cleanup_expired_conversations()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  deleted_count integer;
begin
  with deleted as (
    delete from public.conversations
    where expires_at <= now()
    returning id
  )
  select count(*) into deleted_count from deleted;

  -- Minimal operational record (no health data).
  insert into public.cleanup_log (deleted_conversations, ran_at)
  values (deleted_count, now());

  return jsonb_build_object(
    'deleted_conversations', deleted_count,
    'ran_at', now()
  );
end;
$$;

revoke execute on function public.cleanup_expired_conversations() from public, anon, authenticated;
grant execute on function public.cleanup_expired_conversations() to service_role;

-- ---------- Storage paths of expired reports (for file deletion) ----------
-- The backend calls this BEFORE running cleanup so it can delete PDF files
-- from the private bucket while the rows still exist.
create or replace function public.list_expired_report_files()
returns table (storage_path text)
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select r.storage_path
  from public.reports r
  join public.conversations c on c.id = r.conversation_id
  where c.expires_at <= now() and r.storage_path is not null;
$$;

revoke execute on function public.list_expired_report_files() from public, anon, authenticated;
grant execute on function public.list_expired_report_files() to service_role;

-- Record deleted file counts from the backend.
create or replace function public.record_cleanup_files(p_deleted_files integer, p_status text default 'ok')
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.cleanup_log (deleted_conversations, deleted_files, status, ran_at)
  values (0, coalesce(p_deleted_files, 0), coalesce(p_status, 'ok'), now());
end;
$$;

revoke execute on function public.record_cleanup_files(integer, text) from public, anon, authenticated;
grant execute on function public.record_cleanup_files(integer, text) to service_role;

-- =============================================================
-- Scheduled execution (Supabase Cron) — requires a hosted Supabase
-- project; configure after deployment authorization:
--
--   select cron.schedule(
--     'akidoct-cleanup',
--     '*/15 * * * *',
--     $$ select public.cleanup_expired_conversations(); $$
--   );
--
-- Locally, the same function is invoked by POST /api/admin/cleanup
-- (authorized with CLEANUP_SECRET), which also deletes stored PDF files.
-- =============================================================
