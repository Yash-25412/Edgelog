import type { SupabaseClient } from "@supabase/supabase-js";
import type { Bar } from "./import/bars.ts";
import { chartWindow, type ChartWindow } from "./engine/chartwindow.ts";
import { unpackDay, type DayRow } from "./engine/series.ts";
import type { Trade } from "./types.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */

const shiftDay = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);

/** Saved 1-minute candles for a symbol between two broker days (inclusive), oldest first. */
export async function loadCandleBars(sb: SupabaseClient, symbol: string, fromDay: string, toDay: string): Promise<Bar[]> {
  const { data, error } = await sb.from("candles").select("day, bars").eq("symbol", symbol.toUpperCase()).gte("day", fromDay).lte("day", toDay).order("day", { ascending: true });
  if (error) return [];
  return (data ?? []).flatMap((r: any) => unpackDay(r.day, r.bars as DayRow[]));
}

/** The candles around a trade: 5 days before entry (to cross a weekend), 2 after the exit. */
export const tradeCandleRange = (t: Pick<Trade, "openTime" | "closeTime">) => ({ from: shiftDay(t.openTime.slice(0, 10), -5), to: shiftDay(t.closeTime.slice(0, 10), 2) });

/** The 100-candle snapshot for a trade, built from saved candles; null when they do not cover the trade. */
export async function chartFromCandles(sb: SupabaseClient, t: Trade): Promise<ChartWindow | null> {
  const r = tradeCandleRange(t);
  const bars = await loadCandleBars(sb, t.symbol, r.from, r.to);
  return bars.length ? chartWindow(t, bars) : null;
}

/** Which trades are covered by saved candles (their entry day and exit day both have candles). */
export async function coveredTradeIds(sb: SupabaseClient, trades: Trade[]): Promise<Set<string>> {
  const out = new Set<string>();
  const { data, error } = await sb.from("candles").select("symbol, day").limit(20000);
  if (error) return out;
  const have = new Set((data ?? []).map((r: any) => `${r.symbol}|${r.day}`));
  for (const t of trades) {
    const s = t.symbol.toUpperCase();
    if (t.dbId && have.has(`${s}|${t.openTime.slice(0, 10)}`) && have.has(`${s}|${t.closeTime.slice(0, 10)}`)) out.add(t.dbId);
  }
  return out;
}
