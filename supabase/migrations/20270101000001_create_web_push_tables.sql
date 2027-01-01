-- Khatwa: Web Push preferences, device subscriptions, delivery deduplication logs, Vault cron secret, and 15-minute pg_cron schedule

create extension if not exists pg_net;

create index if not exists events_user_created_active_idx
  on public.events (user_id, created_at desc)
  where deleted_at is null;

-- 1. Per-user Web Push preferences
create table if not exists public.push_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  enabled boolean not null default false,
  enabled_at timestamptz null,
  timezone text not null default 'UTC' check (char_length(btrim(timezone)) between 1 and 80),
  morning_enabled boolean not null default true,
  morning_time text not null default '12:00' check (morning_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  afternoon_enabled boolean not null default true,
  afternoon_time text not null default '15:00' check (afternoon_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  evening_enabled boolean not null default true,
  evening_time text not null default '18:00' check (evening_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  night_enabled boolean not null default true,
  night_time text not null default '21:00' check (night_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  recap_enabled boolean not null default true,
  recap_time text not null default '10:00' check (recap_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  backup_enabled boolean not null default true,
  backup_time text not null default '11:00' check (backup_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  last_backup_exported_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_push_preferences_updated_at on public.push_preferences;
create trigger trg_push_preferences_updated_at
  before insert or update on public.push_preferences
  for each row
  execute function public.set_events_updated_at();

alter table public.push_preferences enable row level security;

revoke all on table public.push_preferences from anon, public;
revoke truncate, trigger, references on table public.push_preferences from authenticated;
grant select, insert, update, delete on table public.push_preferences to authenticated;

drop policy if exists "Users can view own push preferences" on public.push_preferences;
create policy "Users can view own push preferences"
  on public.push_preferences for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own push preferences" on public.push_preferences;
create policy "Users can insert own push preferences"
  on public.push_preferences for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update own push preferences" on public.push_preferences;
create policy "Users can update own push preferences"
  on public.push_preferences for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own push preferences" on public.push_preferences;
create policy "Users can delete own push preferences"
  on public.push_preferences for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 2. Browser / device Web Push subscriptions (single device follows active user only)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text null,
  is_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_active_idx
  on public.push_subscriptions (user_id, is_active);

drop trigger if exists trg_push_subscriptions_updated_at on public.push_subscriptions;
create trigger trg_push_subscriptions_updated_at
  before insert or update on public.push_subscriptions
  for each row
  execute function public.set_events_updated_at();

alter table public.push_subscriptions enable row level security;

revoke all on table public.push_subscriptions from anon, public;
revoke truncate, trigger, references on table public.push_subscriptions from authenticated;
grant select, insert, update, delete on table public.push_subscriptions to authenticated;

drop policy if exists "Users can view own push subscriptions" on public.push_subscriptions;
create policy "Users can view own push subscriptions"
  on public.push_subscriptions for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert own push subscriptions" on public.push_subscriptions;
create policy "Users can insert own push subscriptions"
  on public.push_subscriptions for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update own push subscriptions" on public.push_subscriptions;
create policy "Users can update own push subscriptions"
  on public.push_subscriptions for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete own push subscriptions" on public.push_subscriptions;
create policy "Users can delete own push subscriptions"
  on public.push_subscriptions for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Atomic device subscription claim: removes endpoint from any previous account on this device
create or replace function public.claim_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  if p_endpoint is null or char_length(btrim(p_endpoint)) = 0 then
    raise exception 'INVALID_ENDPOINT';
  end if;

  delete from public.push_subscriptions
  where endpoint = p_endpoint
    and user_id <> v_uid;

  insert into public.push_subscriptions (
    user_id,
    endpoint,
    p256dh,
    auth,
    user_agent,
    is_active,
    last_seen_at
  )
  values (
    v_uid,
    p_endpoint,
    p_p256dh,
    p_auth,
    p_user_agent,
    true,
    now()
  )
  on conflict (endpoint) do update set
    user_id = v_uid,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    user_agent = excluded.user_agent,
    is_active = true,
    last_seen_at = now();
end;
$$;

revoke all on function public.claim_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.claim_push_subscription(text, text, text, text) to authenticated;

-- 3. Server-only deduplication log (cascade delete on account removal)
create table if not exists public.push_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null check (notification_type in ('morning', 'afternoon', 'evening', 'night', 'recap', 'backup')),
  period_key text not null,
  sent_at timestamptz not null default now()
);

create unique index if not exists push_delivery_logs_unique_idx
  on public.push_delivery_logs (user_id, notification_type, period_key);

alter table public.push_delivery_logs enable row level security;
revoke all on table public.push_delivery_logs from anon, authenticated, public;

-- 4. Vault secret & service-role verification helper for pg_cron -> send-push
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'push_cron_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'push_cron_secret',
      'Scheduler secret for Khatwa send-push Edge Function'
    );
  end if;
end
$$;

create or replace function public.verify_push_cron_secret(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stored text;
begin
  if p_secret is null or length(p_secret) < 16 then
    return false;
  end if;

  select decrypted_secret into v_stored
  from vault.decrypted_secrets
  where name = 'push_cron_secret'
  limit 1;

  if v_stored is null then
    return false;
  end if;

  return extensions.digest(p_secret, 'sha256') = extensions.digest(v_stored, 'sha256');
end;
$$;

revoke all on function public.verify_push_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_push_cron_secret(text) to service_role;

-- 5. Schedule send-push every 15 minutes via pg_cron + pg_net
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname = 'khatwa-send-web-push';

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
end
$$;

select cron.schedule(
  'khatwa-send-web-push',
  '*/15 * * * *',
  $cron$
    select net.http_post(
      url := 'https://tixbqssrvklrqlgiemqw.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret' limit 1)
      ),
      body := '{}'::jsonb
    );
  $cron$
);
