import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { candleDays, tradesFromDeals, syncStamp, type SyncBar, type SyncDeal, type SyncOrder } from "@/lib/import/mt5deals";
import { tradeToRow, ledgerToRow } from "@/lib/db";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

/** The EdgeLog Sync EA calls GET once to check the address is right. */
export async function GET() {
  return json({ ok: true, app: "EdgeLog", endpoint: "mt5-sync", version: 1 });
}

/**
 * Body sent by EdgeLogSync.mq5:
 * { account: {login, server, company, currency, balance}, window_from, deals: SyncDeal[], orders: SyncOrder[],
 *   candles: [{ symbol, bars: [["YYYY.MM.DD HH:MM", o, h, l, c, tickVol], ...] }] }
 * The key comes in the X-EdgeLog-Key header.
 */
export async function POST(req: Request) {
  const key = req.headers.get("x-edgelog-key")?.trim();
  if (!key) return json({ error: "Missing sync key. Paste your key into the EA's settings." }, 401);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return json({ error: "Server is missing its Supabase settings." }, 500);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Body is not valid JSON." }, 400); }

  const deals: SyncDeal[] = Array.isArray(body?.deals) ? body.deals : [];
  const orders: SyncOrder[] = Array.isArray(body?.orders) ? body.orders : [];
  const candleSets: { symbol: string; bars: SyncBar[] }[] = Array.isArray(body?.candles) ? body.candles : [];
  if (deals.length > 20000) return json({ error: "Too many deals in one request; lower HistoryDays." }, 413);

  const balance = Number(body?.account?.balance);
  const r = tradesFromDeals(deals, orders, Number.isFinite(balance) ? balance : null);
  // Older deals the EA added only to complete a position sit before the window: their balances are not reliable.
  const from = syncStamp(String(body?.window_from ?? "")) ?? "";
  const ledger = r.ledger.filter((l) => !from || l.time >= from);
  const first = r.ledger[0];
  const startingBalance = first && first.kind === "deposit" && (!from || first.time >= from)
    ? Math.round((first.balance - first.profit - first.commission - first.fee - first.swap) * 100) / 100 : null;

  const { days, bad: badBars } = candleDays(candleSets);
  if (days.length > 40) return json({ error: "Too many days of candles in one request (max 40)." }, 413);

  const sb = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.rpc("edgelog_sync", {
    p_key: key,
    p_meta: {
      login: String(body?.account?.login ?? ""), server: String(body?.account?.server ?? ""), company: String(body?.account?.company ?? ""),
      balance: Number.isFinite(balance) ? balance : null, open: r.open, starting_balance: startingBalance,
    },
    p_trades: r.trades.map((t) => { const { user_id, account_id, ...row } = tradeToRow(t, "", ""); return row; }),
    p_ledger: ledger.map((l) => { const { user_id, account_id, ...row } = ledgerToRow(l, "", ""); return row; }),
    p_candles: days,
  });
  if (error) {
    if (/another MT5 account/i.test(error.message)) return json({ error: "This key belongs to a different MT5 account. Make a separate key on EdgeLog's Connect MT5 page for this account." }, 403);
    if (/invalid sync key/i.test(error.message)) return json({ error: "Sync key not recognised or revoked. Make a new one on EdgeLog's Connect MT5 page." }, 401);
    if (/edgelog_sync|function/i.test(error.message)) return json({ error: "EdgeLog's database is not set up for sync yet (run 0005_mt5_sync.sql)." }, 503);
    return json({ error: error.message }, 500);
  }
  return json({
    ok: true,
    ...(data as object),
    closed_trades_in_batch: r.trades.length,
    open_positions: r.open,
    candle_days_in_batch: days.length,
    skipped_bars: badBars,
    warnings: r.warnings,
  });
}
