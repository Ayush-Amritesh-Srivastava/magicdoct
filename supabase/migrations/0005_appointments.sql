-- =============================================================
-- MagicDoct — 0005: appointments & assessment invites
-- Tables: appointments
--
-- A practice books an appointment against a patient's email address,
-- receives an invite code, and emails the patient a link to the
-- assessment. The link opens /invite/<token>.
--
-- Retention: appointment rows are ACCOUNT METADATA (who was booked,
-- and when) rather than health data, so they are NOT covered by the
-- 24h expiry model — no expires_at, no retention trigger. They live
-- as long as the practice does and are removed with it.
--
-- Security model:
--   * RLS enabled; owner-only policies (user_id = auth.uid()).
--   * user_id is denormalised from the practice so RLS stays a
--     single-column check, matching the conversations pattern.
--   * Reads and writes go through the backend (service role), which
--     re-verifies the JWT and stamps user_id itself.
--   * invite_token is a capability: it only ever reveals appointment
--     identity (practice/doctor/time), never an address or phone.
-- =============================================================

-- ---------- Enums ----------
create type public.appointment_invite_status as enum ('pending', 'sent', 'failed');

-- =============================================================
-- Appointments — one row per booked visit
-- =============================================================
create table public.appointments (
  id uuid primary key default gen_random_uuid(),

  practice_id uuid not null references public.practices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,

  -- Who is coming in
  patient_name text not null check (length(btrim(patient_name)) between 1 and 120),
  patient_email text not null
    check (length(btrim(patient_email)) between 3 and 254 and position('@' in btrim(patient_email)) > 1),
  scheduled_for timestamptz not null,
  reason text check (reason is null or length(btrim(reason)) <= 500),

  -- The code the practice sends to the patient
  invite_token text not null unique check (length(invite_token) between 20 and 64),
  invite_status public.appointment_invite_status not null default 'pending',
  invite_sent_at timestamptz,
  invite_error text check (invite_error is null or length(invite_error) <= 300),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index appointments_user_id_idx on public.appointments (user_id);
create index appointments_practice_id_idx on public.appointments (practice_id);
create index appointments_scheduled_for_idx on public.appointments (scheduled_for);

create trigger appointments_set_updated_at
  before update on public.appointments
  for each row execute function public.set_updated_at();

alter table public.appointments enable row level security;

create policy "appointments_select_own" on public.appointments
  for select to authenticated
  using (user_id = auth.uid());

create policy "appointments_insert_own" on public.appointments
  for insert to authenticated
  with check (user_id = auth.uid());

create policy "appointments_update_own" on public.appointments
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "appointments_delete_own" on public.appointments
  for delete to authenticated
  using (user_id = auth.uid());
