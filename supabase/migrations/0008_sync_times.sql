-- EdgeLog: sync range down to the minute (broker time). Run once in the Supabase SQL Editor after 0007.
-- A 'to' date saved under 0007 meant the whole day, so it becomes 23:59:59 of that day.
alter table public.sync_keys alter column sync_from type timestamp using sync_from::timestamp;
alter table public.sync_keys alter column sync_to type timestamp using (sync_to::timestamp + interval '23 hours 59 minutes 59 seconds');

create or replace function public.edgelog_sync(p_key text, p_meta jsonb, p_trades jsonb, p_ledger jsonb, p_candles jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_user uuid; v_acc uuid; v_key uuid; v_from timestamp; v_to timestamp;
  v_added int := 0; v_led int := 0; v_days int := 0;
begin
  select id, user_id, account_id, sync_from, sync_to into v_key, v_user, v_acc, v_from, v_to
  from sync_keys where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex') and revoked_at is null;
  if not found then raise exception 'invalid sync key' using errcode = '28000'; end if;

  -- A key belongs to the first MT5 login that uses it. Another login on the same terminal is refused,
  -- so switching accounts in MT5 can never pour one account's trades into another EdgeLog account.
  update sync_keys set bound_login = coalesce(bound_login, nullif(p_meta->>'login', '')) where id = v_key;
  if exists (select 1 from sync_keys where id = v_key and bound_login is distinct from nullif(p_meta->>'login', '') and bound_login is not null) then
    raise exception 'sync key belongs to another MT5 account' using errcode = '28000';
  end if;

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
  where (v_from is null or r.open_time >= v_from) and (v_to is null or r.close_time <= v_to)
  on conflict (account_id, external_id) do nothing;
  get diagnostics v_added = row_count;

  insert into ledger_rows (user_id, account_id, deal_id, time, kind, symbol, side, volume, price, commission, fee, swap, profit, balance, comment)
  select v_user, v_acc, r.deal_id, r.time, r.kind, r.symbol, r.side, r.volume, r.price, r.commission, r.fee, r.swap, r.profit, r.balance, r.comment
  from jsonb_to_recordset(coalesce(p_ledger, '[]'::jsonb)) as r(
    deal_id text, time timestamp, kind text, symbol text, side text, volume numeric, price numeric,
    commission numeric, fee numeric, swap numeric, profit numeric, balance numeric, comment text)
  where (v_from is null or r.time >= v_from) and (v_to is null or r.time <= v_to)
  on conflict (account_id, deal_id) do nothing;
  get diagnostics v_led = row_count;

  -- candles: one row per symbol per broker day; minutes already saved are replaced by the newer copy
  insert into candles (user_id, symbol, day, bars, updated_at)
  select v_user, c.symbol, c.day, c.bars, now()
  from jsonb_to_recordset(coalesce(p_candles, '[]'::jsonb)) as c(symbol text, day text, bars jsonb)
  where (v_from is null or c.day >= to_char(v_from::date - 5, 'YYYY-MM-DD')) and (v_to is null or c.day <= to_char(v_to::date + 2, 'YYYY-MM-DD'))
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
