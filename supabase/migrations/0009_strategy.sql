-- EdgeLog: the Strategy area (one place for a strategy's summary, rules, setups and their screenshots).
-- Run once in the Supabase SQL Editor after 0008. Safe to run again.

-- 1) A strategy: name, summary, core principles, the trade workflow, glossary and open questions.
--    workflow / glossary = [{"title": "...", "body": "...", "refs": [1, 2]}, ...]
create table if not exists public.strategies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  summary text,
  principles text[] not null default '{}',
  workflow jsonb not null default '[]',
  glossary jsonb not null default '[]',
  open_questions text[] not null default '{}',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists strategies_user_name on public.strategies (user_id, lower(name));
alter table public.strategies enable row level security;
drop policy if exists "own strategies" on public.strategies;
create policy "own strategies" on public.strategies
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 2) The numbered rules of a strategy, grouped by section, each with an optional picture.
--    figure_path lives in the private trade-screenshots bucket: <user id>/strategy/<strategy id>/...
create table if not exists public.strategy_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  strategy_id uuid not null references public.strategies(id) on delete cascade,
  number int not null,
  section text not null default '',
  title text not null,
  body text not null default '',
  points text[] not null default '{}',
  figure_path text,
  figure_caption text,
  created_at timestamptz not null default now(),
  unique (strategy_id, number)
);
create index if not exists strategy_rules_user on public.strategy_rules (user_id);
alter table public.strategy_rules enable row level security;
drop policy if exists "own strategy rules" on public.strategy_rules;
create policy "own strategy rules" on public.strategy_rules
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 3) Setups belong to a strategy and carry their checklist, entry / stop / target and the rules they use.
--    Existing setups keep their id, so every trade already tagged with them stays tagged.
alter table public.setups add column if not exists strategy_id uuid references public.strategies(id) on delete set null;
alter table public.setups add column if not exists conditions text[] not null default '{}';
alter table public.setups add column if not exists entry_rule text;
alter table public.setups add column if not exists stop_rule text;
alter table public.setups add column if not exists target_rule text;
alter table public.setups add column if not exists rule_refs int[] not null default '{}';
alter table public.setups add column if not exists sort_order int not null default 0;

-- 4) Screenshots of a setup, each with a name and a description.
--    path lives in the private trade-screenshots bucket: <user id>/setups/<setup id>/...
--    (the bucket's policies from 0002/0003 already limit every file to its owner's folder; no storage change needed)
create table if not exists public.setup_shots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  setup_id uuid not null references public.setups(id) on delete cascade,
  path text not null,
  name text not null default '',
  description text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists setup_shots_setup on public.setup_shots (setup_id);
alter table public.setup_shots enable row level security;
drop policy if exists "own setup shots" on public.setup_shots;
create policy "own setup shots" on public.setup_shots
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

