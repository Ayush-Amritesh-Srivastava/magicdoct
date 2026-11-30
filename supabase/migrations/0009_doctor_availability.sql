-- =============================================================
-- MagicDoct — 0009: doctor availability (days + time slots)
--
-- The organisation gives each doctor working DAYS and, per day, a list of
-- TIME SLOTS (HH:mm). Booking offers only those slots: the patient/org
-- picks a date → the slots for that weekday appear → appointments inside
-- one slot are numbered by booking order (priority #1, #2, …).
--
-- Stored as JSONB on the doctor row (one doctor = one small object, edited
-- rarely) rather than a new table:
--
--   { "mon": ["09:00", "09:30", "10:00"], "tue": ["16:00"] }
--
-- Absent day = not working that day. The backend validates the shape on
-- every write (keys ∈ mon..sun, slots match ^([01]\d|2[0-3]):[0-5]\d$).
-- =============================================================

alter table public.doctors
  add column if not exists availability jsonb not null default '{}'::jsonb;

comment on column public.doctors.availability is
  'Working days -> time slots (HH:mm), e.g. {"mon":["09:00","10:00"]}. Empty object = no slots published yet.';
