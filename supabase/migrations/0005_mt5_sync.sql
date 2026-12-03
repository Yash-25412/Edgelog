-- EdgeLog: MT5 auto-sync. Run once in the Supabase SQL Editor after 0004.
-- A sync key links one EdgeLog account to the EdgeLog Sync expert advisor running in MetaTrader 5.
-- Only a hash of the key is stored; the key itself is shown to the user once.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.sync_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  key_hash text not null unique,
  key_hint text not null,                 -- last 4 characters, to tell keys apart
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  last_sync_at timestamptz,
  last_login text,                        -- MT5 account number that last synced
  last_server text,
  last_result jsonb
);
alter table public.sync_keys enable row level security;
drop policy if exists "own sync keys read" on public.sync_keys;
create policy "own sync keys read" on public.sync_keys for select using (user_id = auth.uid());
drop policy if exists "own sync keys revoke" on public.sync_keys;
create policy "own sync keys revoke" on public.sync_keys for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own sync keys delete" on public.sync_keys;
create policy "own sync keys delete" on public.sync_keys for delete using (user_id = auth.uid());

-- Signed-in user makes a key for one of their accounts. Returns the key (only time it is visible).
create or replace function public.edgelog_create_sync_key(p_account uuid)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare k text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from accounts where id = p_account and user_id = auth.uid()) then
    raise exception 'Account not found.';
  end if;
  k := 'el_' || encode(gen_random_bytes(24), 'hex');
  insert into sync_keys (user_id, account_id, key_hash, key_hint)
  values (auth.uid(), p_account, encode(digest(k, 'sha256'), 'hex'), right(k, 4));
  return k;
end $$;
revoke all on function public.edgelog_create_sync_key(uuid) from public;
grant execute on function public.edgelog_create_sync_key(uuid) to authenticated;

-- Called by the EdgeLog server (/api/mt5/sync) with a key, never with a user session.
-- Writes only into the account the key belongs to. Existing trades and deals are never overwritten.
create or replace function public.edgelog_sync(p_key text, p_meta jsonb, p_trades jsonb, p_ledger jsonb, p_candles jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_user uuid; v_acc uuid; v_key uuid;
  v_added int := 0; v_led int := 0; v_days int := 0;
begin
  select id, user_id, account_id into v_key, v_user, v_acc
  from sync_keys where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex') and revoked_at is null;
  if not found then raise exception 'invalid sync key' using errcode = '28000'; end if;

  insert into trades (user_id, account_id, external_id, symbol, side, volume, open_time, open_price, sl, tp,
                      initial_sl, initial_tp, close_time, close_price, commission, swap, profit, net,
                      exit_reason, risk_money, r_multiple, exits)
  select v_user, v_acc, r.external_id, r.symbol, r.side, r.volume, r.open_time, r.open_price, r.sl, r.tp,
         r.initial_sl, r.initial_tp, r.close_time, r.close_price, r.commission, r.swap, r.profit, r.net,
         r.exit_reason, r.risk_money, r.r_multiple, coalesce(r.exits, '[]'::jsonb)
  from jsonb_to_recordset(coalesce(p_trades, '[]'::jsonb)) as r(
    external_id text, symbol text, side text, volume numeric, open_time timestamp, open_price numeric, sl numeric, tp numeric,
    initial_sl numeric, initial_tp numeric, close_time timestamp, close_price numeric, commission numeric, swap numeric,
    profit numeric, net numeric, exit_reason text, risk_money numeric, r_multiple numeric, exits jsonb)
  on conflict (account_id, external_id) do nothing;
  get diagnostics v_added = row_count;

  insert into ledger_rows (user_id, account_id, deal_id, time, kind, symbol, side, volume, price, commission, fee, swap, profit, balance, comment)
  select v_user, v_acc, r.deal_id, r.time, r.kind, r.symbol, r.side, r.volume, r.price, r.commission, r.fee, r.swap, r.profit, r.balance, r.comment
  from jsonb_to_recordset(coalesce(p_ledger, '[]'::jsonb)) as r(
    deal_id text, time timestamp, kind text, symbol text, side text, volume numeric, price numeric,
    commission numeric, fee numeric, swap numeric, profit numeric, balance numeric, comment text)
  on conflict (account_id, deal_id) do nothing;
  get diagnostics v_led = row_count;

  -- candles: one row per symbol per broker day; minutes already saved are replaced by the newer copy
  insert into candles (user_id, symbol, day, bars, updated_at)
  select v_user, c.symbol, c.day, c.bars, now()
  from jsonb_to_recordset(coalesce(p_candles, '[]'::jsonb)) as c(symbol text, day text, bars jsonb)
  on conflict (user_id, symbol, day) do update set
    bars = (
      select coalesce(jsonb_agg(m.b order by (m.b->>0)::int), '[]'::jsonb)
      from (
        select distinct on ((x.b->>0)::int) x.b
        from (
          select b, 1 as pri from jsonb_array_elements(excluded.bars) b
          union all
          select b, 2 as pri from jsonb_array_elements(candles.bars) b
        ) x
        order by (x.b->>0)::int, x.pri
      ) m
    ),
    updated_at = now();
  get diagnostics v_days = row_count;

  update accounts set
    starting_balance = coalesce(starting_balance, nullif(p_meta->>'starting_balance', '')::numeric),
    firm = coalesce(firm, nullif(p_meta->>'company', ''))
  where id = v_acc;

  update sync_keys set
    last_sync_at = now(),
    last_login = p_meta->>'login',
    last_server = p_meta->>'server',
    last_result = jsonb_build_object('trades_added', v_added, 'deals_added', v_led, 'candle_days', v_days,
                                     'open_positions', coalesce((p_meta->>'open')::int, 0), 'balance', p_meta->'balance')
  where id = v_key;

  return jsonb_build_object('trades_added', v_added, 'deals_added', v_led, 'candle_days', v_days);
end $$;
revoke all on function public.edgelog_sync(text, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function public.edgelog_sync(text, jsonb, jsonb, jsonb, jsonb) to anon, authenticated;
