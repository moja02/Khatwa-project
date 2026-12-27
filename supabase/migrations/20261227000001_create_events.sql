-- Khatwa: events table, indexes, updated_at trigger, least-privilege grants, and strict RLS

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text not null check (char_length(btrim(title)) between 1 and 240),
  category text not null default 'other' check (category in ('work', 'family', 'health', 'expense', 'other')),
  amount numeric(12, 2) null check (amount is null or (amount >= 0 and category = 'expense')),
  date_key date not null,
  event_time text not null check (event_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  event_timestamp bigint not null,
  is_important boolean not null default false,
  version integer not null default 1 check (version >= 1),
  deleted_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists events_user_updated_idx
  on public.events (user_id, updated_at);

create index if not exists events_user_date_active_idx
  on public.events (user_id, date_key, event_time)
  where deleted_at is null;

create or replace function public.set_events_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_events_updated_at on public.events;
create trigger trg_events_updated_at
  before insert or update on public.events
  for each row
  execute function public.set_events_updated_at();

alter table public.events enable row level security;

revoke all on table public.events from anon, public;
revoke truncate, trigger, references on table public.events from authenticated;
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.events to authenticated;

drop policy if exists "Users can view own events" on public.events;
create policy "Users can view own events"
  on public.events for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own events" on public.events;
create policy "Users can insert own events"
  on public.events for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update own events" on public.events;
create policy "Users can update own events"
  on public.events for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own events" on public.events;
create policy "Users can delete own events"
  on public.events for delete
  to authenticated
  using ((select auth.uid()) = user_id);
