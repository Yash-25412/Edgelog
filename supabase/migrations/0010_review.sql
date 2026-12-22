-- EdgeLog: the review loop (review queue, checklist ticks, prop firm limits, day notes).
-- Run once in the Supabase SQL Editor after 0009. Safe to run again.

-- 1) Journal: when a trade was reviewed, and which checklist items were ticked.
--    checks = {"<setup id>": [0, 2, 3], ...}  (positions in that setup's checklist that were met)
alter table public.trade_journal add column if not exists reviewed_at timestamptz;
alter table public.trade_journal add column if not exists checks jsonb not null default '{}';

-- Entries written before this migration count as reviewed, so the queue only holds trades never looked at.
update public.trade_journal
   set reviewed_at = updated_at
 where reviewed_at is null
   and (notes is not null or setup is not null or emotion is not null
        or cardinality(tags) > 0 or cardinality(mistakes) > 0 or cardinality(screenshots) > 0
        or cardinality(setup_ids) > 0);

-- 2) Prop firm limits per account, in account money. Empty = not set.
alter table public.accounts add column if not exists daily_loss_limit numeric(18,2);
alter table public.accounts add column if not exists max_loss_limit numeric(18,2);
alter table public.accounts add column if not exists profit_target numeric(18,2);

-- 3) Day notes: a plan written before a session and the lesson written after it.
--    day is a calendar date (trade days are broker time, as everywhere else).
create table if not exists public.day_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  plan text,
  lesson text,
  updated_at timestamptz not null default now(),
  unique (user_id, day)
);
alter table public.day_notes enable row level security;
drop policy if exists "own day notes" on public.day_notes;
create policy "own day notes" on public.day_notes
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
