-- =============================================================
-- 0006: link assessments to appointments + visit-based retention
--
-- Retention model addition:
--   * An assessment started from an emailed invite link is linked to its
--     appointment (appointment_id on conversations).
--   * Its deadline becomes scheduled_for + 6 hours instead of
--     created_at + 24 hours. Messages and reports inherit the conversation
--     deadline through the existing triggers, and the cleanup job keeps
--     deleting on expires_at <= now(), so nothing else changes.
--   * Assessments NOT linked to an appointment keep the fixed 24h window.
--   * If the visit is already over by more than 6h when the patient starts,
--     the deadline falls back to created_at + 24h (the column must stay
--     strictly after created_at).
-- =============================================================

alter table public.conversations
  add column if not exists appointment_id uuid
  references public.appointments (id) on delete set null;

create index if not exists conversations_appointment_id_idx
  on public.conversations (appointment_id)
  where appointment_id is not null;

-- Replaces the 0001 version: same24h default, plus the visit-based rule.
create or replace function public.set_conversation_expiry()
returns trigger
language plpgsql
as $$
declare
  visit_deadline timestamptz;
begin
  if new.appointment_id is not null then
    select a.scheduled_for + interval '6 hours' into visit_deadline
    from public.appointments a
    where a.id = new.appointment_id;

    if visit_deadline is not null and visit_deadline > new.created_at then
      new.expires_at := visit_deadline;
      return new;
    end if;
    -- Visit already over (or appointment missing): standard window below.
  end if;

  if public.is_service_role() then
    if new.expires_at is null or new.expires_at > new.created_at + interval '24 hours' then
      new.expires_at := new.created_at + interval '24 hours';
    end if;
  else
    new.expires_at := new.created_at + interval '24 hours';
  end if;
  return new;
end;
$$;

-- The trigger (conversations_set_expiry) already points at this function,
-- so only the function body needed replacing. Existing rows are untouched:
-- triggers run on INSERT only.
