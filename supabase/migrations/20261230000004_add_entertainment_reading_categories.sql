-- Add 'reading' (قراءة) and 'entertainment' (ترفيه) categories to public.events
alter table public.events
  drop constraint if exists events_category_check;

alter table public.events
  add constraint events_category_check
  check (category in ('work', 'family', 'health', 'expense', 'reading', 'entertainment', 'other'));
