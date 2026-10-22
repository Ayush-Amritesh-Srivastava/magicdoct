-- =============================================================
-- AkiDoct — 0001: initial schema
-- Tables: profiles, conversations, messages, reports
--
-- Security model:
--   * RLS enabled on every table; users can only ever read their own rows.
--   * Expired rows are invisible to clients even before physical cleanup
--     (policies require expires_at > now()).
--   * Fixed 24-hour retention: expires_at is enforced by trigger at insert,
--     never extended by activity, and immutable on update for ALL roles.
--   * All writes (messages, reports, state) happen through the backend
--     service role; clients get read-only access plus conversation delete.
-- =============================================================

create extension if not exists pgcrypto;

-- ---------- Enums ----------
create type public.message_role as enum ('user', 'assistant');
create type public.conversation_status as enum ('active', 'completed');
create type public.conversation_stage as enum ('interview', 'report_ready');

-- ---------- Helper: is this request running as the service role? ----------
create or replace function public.is_service_role()
returns boolean
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::json->>'role',
    ''
  ) = 'service_role';
$$;

-- =============================================================
-- Profiles — minimal account data (email/password live in auth.users)
-- =============================================================
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = auth.uid());

create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (id = auth.uid());
-- No client update/delete policies: account lifecycle is handled server-side.

-- =============================================================
-- Conversations — one health assessment session (24h lifetime)
-- =============================================================
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- Fixed deadline: created_at + 24h. Set by trigger; NEVER reset by activity.
  expires_at timestamptz not null,
  last_activity_at timestamptz not null default now(),
  status public.conversation_status not null default 'active',
  current_stage public.conversation_stage not null default 'interview',
  -- Structured adaptive-interview state (what is known / unknown / contradictory).
  assessment_state jsonb not null default '{}'::jsonb,
  constraint conversations_expiry_after_creation check (expires_at > created_at)
);

create index conversations_user_id_idx on public.conversations (user_id);
create index conversations_expires_at_idx on public.conversations (expires_at);

-- Enforce the fixed 24h window at insert:
--   * clients: expiry is always created_at + 24h regardless of supplied value
--   * service role: may set it explicitly (tests), but never beyond +24h
create or replace function public.set_conversation_expiry()
returns trigger
language plpgsql
as $$
begin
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

create trigger conversations_set_expiry
  before insert on public.conversations
  for each row execute function public.set_conversation_expiry();

-- Immutable columns for ALL roles (even the service role never moves a deadline).
create or replace function public.protect_conversation_columns()
returns trigger
language plpgsql
as $$
begin
  if new.id <> old.id
     or new.user_id <> old.user_id
     or new.created_at <> old.created_at
     or new.expires_at <> old.expires_at then
    raise exception 'conversations: id, user_id, created_at and expires_at are immutable';
  end if;
  return new;
end;
$$;

create trigger conversations_protect
  before update on public.conversations
  for each row execute function public.protect_conversation_columns();

alter table public.conversations enable row level security;

-- Clients: read own, unexpired conversations only; delete (with cascade) own ones.
create policy "conversations_select_own_unexpired" on public.conversations
  for select to authenticated
  using (user_id = auth.uid() and expires_at > now());

create policy "conversations_delete_own" on public.conversations
  for delete to authenticated
  using (user_id = auth.uid());
-- No client INSERT/UPDATE policies: creation and state updates go through the backend.

-- =============================================================
-- Messages — chat transcript, ordered, same 24h deadline as conversation
-- =============================================================
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.message_role not null,
  content text not null check (char_length(content) between 1 and 8000),
  sequence_number integer not null check (sequence_number >= 0),
  -- Client-supplied idempotency key: retried requests cannot duplicate messages.
  client_message_id text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null, -- copied from conversation by trigger
  constraint messages_conversation_sequence_unique unique (conversation_id, sequence_number),
  constraint messages_conversation_client_unique unique (conversation_id, client_message_id)
);

create index messages_conversation_seq_idx on public.messages (conversation_id, sequence_number);
create index messages_conversation_id_idx on public.messages (conversation_id);
create index messages_expires_at_idx on public.messages (expires_at);

-- Deadline is inherited from the conversation; a message can never outlive it.
create or replace function public.set_message_expiry()
returns trigger
language plpgsql
as $$
declare
  conv_expires timestamptz;
begin
  select c.expires_at into conv_expires
  from public.conversations c where c.id = new.conversation_id;

  if conv_expires is null then
    raise exception 'messages: conversation not found';
  end if;

  new.expires_at := conv_expires;
  return new;
end;
$$;

create trigger messages_set_expiry
  before insert on public.messages
  for each row execute function public.set_message_expiry();

create or replace function public.protect_message_columns()
returns trigger
language plpgsql
as $$
begin
  if new.id <> old.id
     or new.conversation_id <> old.conversation_id
     or new.user_id <> old.user_id
     or new.created_at <> old.created_at
     or new.expires_at <> old.expires_at
     or new.sequence_number <> old.sequence_number
     or new.role <> old.role then
    raise exception 'messages: identity, ordering and expiry columns are immutable';
  end if;
  return new;
end;
$$;

create trigger messages_protect
  before update on public.messages
  for each row execute function public.protect_message_columns();

alter table public.messages enable row level security;

create policy "messages_select_own_unexpired" on public.messages
  for select to authenticated
  using (user_id = auth.uid() and expires_at > now());
-- No client INSERT/UPDATE/DELETE: transcript writes happen only via the backend.
-- (User-initiated deletion goes through deleting the parent conversation.)

-- =============================================================
-- Reports — structured assessment report (+ optional private PDF)
-- =============================================================
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null, -- copied from conversation by trigger
  -- Path inside the PRIVATE 'report-pdfs' bucket (never a public URL).
  storage_path text,
  report_data jsonb not null,
  constraint reports_one_per_conversation unique (conversation_id)
);

create index reports_user_id_idx on public.reports (user_id);
create index reports_expires_at_idx on public.reports (expires_at);

create or replace function public.set_report_expiry()
returns trigger
language plpgsql
as $$
declare
  conv_expires timestamptz;
begin
  select c.expires_at into conv_expires
  from public.conversations c where c.id = new.conversation_id;

  if conv_expires is null then
    raise exception 'reports: conversation not found';
  end if;

  new.expires_at := conv_expires;
  return new;
end;
$$;

create trigger reports_set_expiry
  before insert on public.reports
  for each row execute function public.set_report_expiry();

create or replace function public.protect_report_columns()
returns trigger
language plpgsql
as $$
begin
  if new.id <> old.id
     or new.conversation_id <> old.conversation_id
     or new.user_id <> old.user_id
     or new.created_at <> old.created_at
     or new.expires_at <> old.expires_at then
    raise exception 'reports: identity and expiry columns are immutable';
  end if;
  return new;
end;
$$;

create trigger reports_protect
  before update on public.reports
  for each row execute function public.protect_report_columns();

alter table public.reports enable row level security;

create policy "reports_select_own_unexpired" on public.reports
  for select to authenticated
  using (user_id = auth.uid() and expires_at > now());
-- Writes only via the backend service role.
