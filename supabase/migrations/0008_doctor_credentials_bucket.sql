-- =============================================================
-- MagicDoct — 0008: doctor credentials bucket (CSV)
--
-- Doctors do NOT get a Supabase Auth account. When the organisation adds a
-- doctor it sends only the name; the backend generates a machine id
-- (DOC-XXXXXX) and a password and appends them to ONE CSV file in this
-- private bucket:
--
--   practice_id,row_id,doctor_id,name,password,created_at
--
-- Sign-in posts that pair to POST /api/doctors/login, which verifies it
-- here (server-side) and returns a signed token. The organisation reads its
-- own doctors' ids/passwords back through GET /api/account/doctors.
--
-- The bucket is private with NO storage policies for anon/authenticated:
-- only the backend service role can read or write the file, so credentials
-- are never reachable from the browser.
-- =============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'doctor-credentials',
  'doctor-credentials',
  false,
  1048576,
  array['text/csv']::text[]
)
on conflict (id) do nothing;
