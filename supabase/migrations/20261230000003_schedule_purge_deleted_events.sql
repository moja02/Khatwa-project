-- Khatwa: partial index for deleted events and daily pg_cron permanent purge after 30 days

create extension if not exists pg_cron;

create index if not exists events_deleted_at_idx
  on public.events (deleted_at)
  where deleted_at is not null;

select cron.schedule(
  'khatwa-purge-deleted-events',
  '0 3 * * *',
  $cron$
    delete from public.events
    where id in (
      select id
      from public.events
      where deleted_at is not null
        and deleted_at < now() - interval '30 days'
      limit 5000
    );
  $cron$
);
