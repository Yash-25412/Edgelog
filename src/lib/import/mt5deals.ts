import type { ExitReason, Fill, LedgerKind, LedgerRow, Side, Stamp, Trade } from "../types.ts";

/**
 * Builds trades and the balance ledger from raw MT5 deals, as sent by the EdgeLog Sync expert
 * advisor running inside the trader's own MetaTrader 5 terminal. Produces exactly the same Trade
 * shape (and the same position ids) as the report import, so a trade that was imported from a
 * report and later synced is the same row, never a duplicate.
 */

export interface SyncDeal {
  ticket: string | number;
  order?: string | number;
  position: string | number;
  /** Broker server time, "YYYY.MM.DD HH:MM:SS" (MQL5 TimeToString) or "YYYY-MM-DDTHH:MM:SS". */
  time: string;
  /** buy, sell, balance, credit, ... */
  type: string;
  /** in, out, inout, out_by, or "" for balance operations. */
  entry: string;
  symbol?: string;
  volume?: number;
  price?: number;
  commission?: number;
  fee?: number;
  swap?: number;
  profit?: number;
  comment?: string;
  /** Why the deal happened: sl, tp, so (stop out), or anything else. */
  reason?: string;
  /** Stop / target on the position when this deal executed (0 = none). */
  sl?: number;
  tp?: number;
}

export interface SyncOrder {
  ticket: string | number;
  position?: string | number;
  sl?: number;
  tp?: number;
}

export interface SyncResult {
  trades: Trade[];
  ledger: LedgerRow[];
  /** Positions with deals in the batch that are still open (not returned as trades). */
  open: number;
  warnings: string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const z = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
const level = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null);

const STAMP_RE = /^(\d{4})[.\-](\d{2})[.\-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
export function syncStamp(s: string): Stamp | null {
  const m = STAMP_RE.exec(String(s ?? "").trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? "00"}` : null;
}

function reasonOf(d: SyncDeal): ExitReason {
  const r = (d.reason ?? "").toLowerCase();
  if (r === "sl") return "sl";
  if (r === "tp") return "tp";
  if (r === "so") return "stop_out";
  const c = (d.comment ?? "").toLowerCase();
  if (c.startsWith("[sl")) return "sl";
  if (c.startsWith("[tp")) return "tp";
  if (c.startsWith("so:")) return "stop_out";
  return "manual";
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const byTime = <T extends { time: Stamp; ticket: string }>(a: T, b: T) =>
  a.time < b.time ? -1 : a.time > b.time ? 1 : Number(a.ticket) - Number(b.ticket);

/**
 * @param balanceNow the account balance at the moment the batch was read. The batch must hold
 *   every deal up to that moment; balances are then worked out backwards, deal by deal. Without
 *   it no ledger is returned (trades still are).
 */
export function tradesFromDeals(dealsIn: SyncDeal[], orders: SyncOrder[], balanceNow: number | null): SyncResult {
  const warnings: string[] = [];
  const deals = dealsIn
    .map((d) => ({ ...d, ticket: String(d.ticket), position: String(d.position ?? ""), time: syncStamp(d.time)!, type: String(d.type).toLowerCase(), entry: String(d.entry ?? "").toLowerCase() }))
    .filter((d) => {
      if (!d.time) warnings.push(`Deal ${d.ticket} has an unreadable time and was skipped.`);
      return !!d.time;
    })
    .sort(byTime);

  // ---- ledger ---------------------------------------------------------------
  let ledger: LedgerRow[] = [];
  if (balanceNow !== null && Number.isFinite(balanceNow)) {
    let bal = balanceNow;
    const rows: LedgerRow[] = [];
    for (let i = deals.length - 1; i >= 0; i--) {
      const d = deals[i];
      const side: Side | null = d.type === "buy" || d.type === "sell" ? d.type : null;
      let kind: LedgerKind;
      if (side) kind = d.entry === "in" ? "entry" : d.entry === "out" || d.entry === "out_by" ? "exit" : "other";
      else if (d.type === "balance") kind = z(d.profit) >= 0 ? "deposit" : "withdrawal";
      else if (d.type === "credit") kind = "credit";
      else kind = "other";
      rows.push({
        time: d.time, dealId: d.ticket, kind, symbol: d.symbol || null, side, volume: z(d.volume), price: z(d.price),
        commission: z(d.commission), fee: z(d.fee), swap: z(d.swap), profit: z(d.profit), balance: r2(bal), comment: d.comment || null,
      });
      // credit does not move the balance in MT5
      if (kind !== "credit") bal -= z(d.commission) + z(d.fee) + z(d.swap) + z(d.profit);
    }
    ledger = rows.reverse();
  }

  // ---- positions ------------------------------------------------------------
  const initial = new Map<string, { sl: number | null; tp: number | null }>();
  for (const o of orders) initial.set(String(o.ticket), { sl: level(o.sl), tp: level(o.tp) });

  const groups = new Map<string, typeof deals>();
  for (const d of deals) {
    if (d.type !== "buy" && d.type !== "sell") continue;
    if (d.entry === "inout") { warnings.push(`Deal ${d.ticket} reversed position ${d.position}; reversals are not supported yet, that position was skipped.`); groups.set(d.position, []); continue; }
    const g = groups.get(d.position);
    if (g) g.push(d); else groups.set(d.position, [d]);
  }

  type Draft = Omit<Trade, "riskMoney" | "rMultiple">;
  const drafts: Draft[] = [];
  let open = 0;
  const EPS = 1e-9;
  for (const [pos, ds] of groups) {
    if (!ds.length) continue;
    const ins = ds.filter((d) => d.entry === "in"), outs = ds.filter((d) => d.entry === "out" || d.entry === "out_by");
    if (!ins.length) { warnings.push(`Position ${pos}: exit deals without the entry in this batch; skipped.`); continue; }
    const vin = ins.reduce((s, d) => s + z(d.volume), 0), vout = outs.reduce((s, d) => s + z(d.volume), 0);
    if (vout < vin - EPS) { open++; continue; }
    const side = ins[0].type as Side;
    const vw = (xs: typeof ds, v: number) => xs.reduce((s, d) => s + z(d.price) * z(d.volume), 0) / v;
    const commission = r2(ds.reduce((s, d) => s + z(d.commission) + z(d.fee), 0));
    const swap = r2(ds.reduce((s, d) => s + z(d.swap), 0));
    const profit = r2(ds.reduce((s, d) => s + z(d.profit), 0));
    const last = outs[outs.length - 1];
    const firstIn = ins[0];
    const init = initial.get(String(firstIn.order ?? pos)) ?? initial.get(pos) ?? { sl: null, tp: null };
    drafts.push({
      externalId: pos,
      symbol: firstIn.symbol ?? "",
      side,
      volume: Math.round(vin * 10000) / 10000,
      openTime: firstIn.time,
      openPrice: ins.length === 1 ? z(firstIn.price) : Number(vw(ins, vin).toFixed(5)),
      sl: level(last.sl),
      tp: level(last.tp),
      initialSl: init.sl,
      initialTp: init.tp,
      closeTime: last.time,
      closePrice: outs.length === 1 ? z(last.price) : Number(vw(outs, vout).toFixed(5)),
      commission,
      swap,
      profit,
      net: r2(profit + commission + swap),
      exits: outs.map((d): Fill => ({ time: d.time, price: z(d.price), volume: z(d.volume), comment: d.comment || null })),
      exitReason: reasonOf(last),
    });
  }

  // money per 1.0 price move per lot, per symbol (same rule as the report import)
  const samples = new Map<string, number[]>();
  for (const t of drafts) {
    const move = (t.closePrice - t.openPrice) * (t.side === "buy" ? 1 : -1);
    if (Math.abs(move) < 1e-9 || t.profit === 0) continue;
    const cs = t.profit / (move * t.volume);
    if (cs > 0) (samples.get(t.symbol) ?? samples.set(t.symbol, []).get(t.symbol)!).push(cs);
  }
  const sizes = new Map([...samples].map(([k, v]) => [k, Math.round(median(v) * 10000) / 10000]));

  const trades: Trade[] = drafts.map((t) => {
    const dist = t.initialSl === null ? null : t.side === "buy" ? t.openPrice - t.initialSl : t.initialSl - t.openPrice;
    const cs = sizes.get(t.symbol);
    const riskMoney = dist !== null && dist > 0 && cs ? r2(dist * t.volume * cs) : null;
    return { ...t, riskMoney, rMultiple: riskMoney ? Math.round((t.net / riskMoney) * 100) / 100 : null };
  });
  trades.sort((a, b) => (a.openTime < b.openTime ? -1 : a.openTime > b.openTime ? 1 : 0));
  return { trades, ledger, open, warnings };
}

/** Candles from the EA: [time "YYYY.MM.DD HH:MM", open, high, low, close, tickVolume]. */
export type SyncBar = [string, number, number, number, number, number];

export interface CandleDay { symbol: string; day: string; bars: number[][] }

/** Groups EA candles into one row per symbol per broker day: [minuteOfDay, o, h, l, c, tickVol], later copies of a minute win. */
export function candleDays(sets: { symbol?: string; bars?: unknown[] }[]): { days: CandleDay[]; bad: number } {
  const days = new Map<string, CandleDay>();
  let bad = 0;
  for (const set of sets) {
    const symbol = String(set?.symbol ?? "").trim().toUpperCase();
    if (!symbol || !Array.isArray(set?.bars)) continue;
    for (const raw of set.bars) {
      const b = raw as unknown[];
      const t = syncStamp(String(b?.[0] ?? ""));
      const v = [1, 2, 3, 4, 5].map((i) => Number(b?.[i]));
      if (!t || v.slice(0, 4).some((x) => !Number.isFinite(x) || x <= 0) || v[1] < Math.max(v[0], v[3]) - 1e-9 || v[2] > Math.min(v[0], v[3]) + 1e-9) { bad++; continue; }
      const day = t.slice(0, 10), k = symbol + "|" + day;
      const minute = Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16));
      (days.get(k) ?? days.set(k, { symbol, day, bars: [] }).get(k)!).bars.push([minute, v[0], v[1], v[2], v[3], Number.isFinite(v[4]) ? v[4] : 0]);
    }
  }
  for (const d of days.values()) {
    const seen = new Map<number, number[]>();
    for (const b of d.bars) seen.set(b[0], b);
    d.bars = [...seen.values()].sort((a, b) => a[0] - b[0]);
  }
  return { days: [...days.values()].sort((a, b) => (a.symbol + a.day < b.symbol + b.day ? -1 : 1)), bad };
}
