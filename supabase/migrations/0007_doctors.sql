-- =============================================================
-- MagicDoct — 0007: doctors (organisation members)
-- Tables: doctors; appointments.doctor_id
--
-- An account creation now builds an ORGANISATION profile that can hold
-- several doctors. Each doctor is its own row so a booking can point at
-- the specific doctor the patient is seeing (appointments.doctor_id),
-- instead of the whole practice having one hard-coded doctor name.
--
-- Retention: ACCOUNT METADATA, not health data — no expires_at column
-- and no retention trigger. Rows live as long as the practice does and
-- are removed with it (ON DELETE CASCADE).
--
-- Security model (same as practices/appointments):
--   * RLS enabled; owner-only policies (user_id = auth.uid()).
--   * Reads go straight from the browser under RLS. Writes go through
--     the backend service role, which re-verifies the JWT and stamps
--     user_id itself.
-- =============================================================

-- =============================================================
-- Doctors — members of a practice, one row per doctor
-- =============================================================
create table public.doctors (
  id uuid primary key default gen_random_uuid(),

  user_id uuid not null references auth.users (id) on delete cascade,
  practice_id uuid not null references public.practices (id) on delete cascade,

  name text not null check (length(btrim(name)) between 1 and 120),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index doctors_user_id_idx on public.doctors (user_id);
create index doctors_practice_id_idx on public.doctors (practice_id);

create trigger doctors_set_updated_at
  before update on public.doctors
  for each row execute function public.set_updated_at();

alter table public.doctors enable row level security;

create policy "doctors_select_own" on public.doctors
  for select to authenticated
  using (user_id = auth.uid());

create policy "doctors_insert_own" on public.doctors
  for insert to authenticated
  with check (user_id = auth.uid());

create policy "doctors_update_own" on public.doctors
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "doctors_delete_own" on public.doctors
  for delete to authenticated
  using (user_id = auth.uid());

-- =============================================================
-- Backfill: give every existing practice a doctor row from the
-- single doctor_name it stored, so those accounts can book with a
-- doctor selection straight away. Idempotent: only fills practices
-- that have no doctor yet.
-- =============================================================
insert into public.doctors (user_id, practice_id, name)
select p.user_id, p.id, p.doctor_name
from public.practices p
where p.doctor_name is not null
  and not exists (
    select 1 from public.doctors d where d.practice_id = p.id
  );

-- =============================================================
-- Appointments point at the doctor the patient is seeing.
--   * nullable: rows booked before this migration keep working, and
--     deleting a doctor must not delete past bookings (SET NULL).
--   * the invite email falls back to practices.doctor_name when null.
-- =============================================================
alter table public.appointments
  add column if not exists doctor_id uuid
  references public.doctors (id) on delete set null;

create index if not exists appointments_doctor_id_idx
  on public.appointments (doctor_id);

-- Backfill existing bookings onto their practice's (first) doctor.
update public.appointments a
set doctor_id = d.id
from public.doctors d
where a.doctor_id is null
  and d.practice_id = a.practice_id;
