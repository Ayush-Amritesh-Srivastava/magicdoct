-- =============================================================
-- MagicDoct — 0004: practice accounts
-- Table: practices
--
-- A practice is the organisation/clinic account a signed-in doctor
-- creates once, from the setup page. Creating it unlocks the
-- practice-scoped sections of the sidebar.
--
-- Retention: this is ACCOUNT METADATA, not health data, so it is
-- deliberately NOT covered by the 24h expiry model — there is no
-- expires_at column and no retention trigger. It lives as long as
-- the auth user does (and is removed with it).
--
-- Security model:
--   * RLS enabled; owner-only policies (user_id = auth.uid()).
--   * Reads go straight from the browser under RLS. Writes go
--     through the backend service role, which re-verifies the JWT
--     and stamps user_id itself.
--   * user_id is UNIQUE: one practice per account for now.
-- =============================================================

-- ---------- Helper: stamp updated_at on every update ----------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- =============================================================
-- Practices — one per user
-- =============================================================
create table public.practices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,

  -- Identity
  name text not null check (length(btrim(name)) between 1 and 120),
  doctor_name text not null check (length(btrim(doctor_name)) between 1 and 120),

  -- Address
  address_line1 text not null check (length(btrim(address_line1)) between 1 and 160),
  address_line2 text check (address_line2 is null or length(btrim(address_line2)) <= 160),
  city text not null check (length(btrim(city)) between 1 and 80),
  postal_code text not null check (length(btrim(postal_code)) between 1 and 20),
  country text not null check (length(btrim(country)) between 1 and 80),

  -- Optional contact + the zone the practice's times are shown in
  phone text check (phone is null or length(btrim(phone)) <= 40),
  timezone text not null default 'UTC' check (length(btrim(timezone)) between 1 and 60),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger practices_set_updated_at
  before update on public.practices
  for each row execute function public.set_updated_at();

alter table public.practices enable row level security;

create policy "practices_select_own" on public.practices
  for select to authenticated
  using (user_id = auth.uid());

create policy "practices_insert_own" on public.practices
  for insert to authenticated
  with check (user_id = auth.uid());

create policy "practices_update_own" on public.practices
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "practices_delete_own" on public.practices
  for delete to authenticated
  using (user_id = auth.uid());
