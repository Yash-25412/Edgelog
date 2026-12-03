import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseMt5Report } from "../src/lib/import/mt5.ts";
import { tradesFromDeals, syncStamp, type SyncDeal, type SyncOrder } from "../src/lib/import/mt5deals.ts";
import type { Cell } from "../src/lib/types.ts";

const report = parseMt5Report(JSON.parse(readFileSync(new URL("./fixtures/mt5-funded-next.json", import.meta.url), "utf8")) as Cell[][]);
const mt = (s: string) => s.replace(/-/g, ".").replace("T", " ");

// Rebuild what the EA would send for the same account: every ledger row becomes a deal,
// tagged with its position id (the EA reads DEAL_POSITION_ID directly).
function dealsFromReport() {
  const posOfExit = new Map<string, { pos: string; sl: number | null; tp: number | null; reason: string }>();
  for (const t of report.trades) {
    t.exits.forEach((e, i) => {
      const row = report.ledger.find((l) => l.kind === "exit" && l.time === e.time && l.price === e.price && l.volume === e.volume && !posOfExit.has(l.dealId));
      if (row) posOfExit.set(row.dealId, { pos: t.externalId, sl: t.sl, tp: t.tp, reason: i === t.exits.length - 1 ? (t.exitReason === "stop_out" ? "so" : t.exitReason ?? "") : "" });
    });
  }
  const posOfEntry = new Map<string, string>();
  for (const t of report.trades) {
    const row = report.ledger.find((l) => l.kind === "entry" && l.time === t.openTime && l.price === t.openPrice && l.volume === t.volume && !posOfEntry.has(l.dealId));
    if (row) posOfEntry.set(row.dealId, t.externalId);
  }
  const deals: SyncDeal[] = report.ledger.map((l) => {
    const x = posOfExit.get(l.dealId);
    const pos = x?.pos ?? posOfEntry.get(l.dealId) ?? "";
    return {
      ticket: l.dealId, order: pos, position: pos, time: mt(l.time), type: l.side ?? (l.kind === "deposit" || l.kind === "withdrawal" ? "balance" : "credit"),
      entry: l.kind === "entry" ? "in" : l.kind === "exit" ? "out" : "", symbol: l.symbol ?? "", volume: l.volume, price: l.price,
      commission: l.commission, fee: l.fee, swap: l.swap, profit: l.profit, comment: l.comment ?? "", reason: x?.reason ?? "",
      sl: x?.sl ?? 0, tp: x?.tp ?? 0,
    };
  });
  const orders: SyncOrder[] = report.trades.map((t) => ({ ticket: t.externalId, position: t.externalId, sl: t.initialSl ?? 0, tp: t.initialTp ?? 0 }));
  return { deals, orders };
}

test("synced deals rebuild exactly the trades the report import produced", () => {
  const { deals, orders } = dealsFromReport();
  const r = tradesFromDeals(deals, orders, report.endingBalance);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.open, 0);
  assert.equal(r.trades.length, report.trades.length);
  const byId = new Map(report.trades.map((t) => [t.externalId, t]));
  for (const t of r.trades) {
    const want = byId.get(t.externalId)!;
    for (const k of ["side", "volume", "openTime", "openPrice", "closeTime", "closePrice", "sl", "tp", "initialSl", "initialTp", "net", "exitReason", "riskMoney", "rMultiple"] as const) {
      assert.deepEqual(t[k], want[k], `${t.externalId} ${k}`);
    }
    assert.equal(t.exits.length, want.exits.length);
  }
  assert.equal(Math.round(r.trades.reduce((s, t) => s + t.net, 0) * 100) / 100, 107.56);
});

test("balances are worked out backwards and match the report's ledger", () => {
  const { deals, orders } = dealsFromReport();
  const r = tradesFromDeals(deals, orders, report.endingBalance);
  assert.equal(r.ledger.length, report.ledger.length);
  r.ledger.forEach((l, i) => assert.equal(l.balance, report.ledger[i].balance, `deal ${l.dealId}`));
  assert.equal(tradesFromDeals(deals, orders, null).ledger.length, 0);
});

test("open positions are held back; a reversal is reported, not guessed", () => {
  const d = (o: Partial<SyncDeal>): SyncDeal => ({ ticket: 1, position: 9, time: "2026.12.01 10:00:00", type: "buy", entry: "in", symbol: "XAUUSD", volume: 0.02, price: 4000, ...o });
  const openOnly = tradesFromDeals([d({}), d({ ticket: 2, entry: "out", type: "sell", volume: 0.01, price: 4010, time: "2026.12.01 10:05" , profit: 10 })], [], null);
  assert.equal(openOnly.trades.length, 0);
  assert.equal(openOnly.open, 1);
  const rev = tradesFromDeals([d({}), d({ ticket: 2, entry: "inout", type: "sell", volume: 0.04 })], [], null);
  assert.equal(rev.trades.length, 0);
  assert.match(rev.warnings[0], /reversals/);
  assert.equal(syncStamp("2026.12.01 10:05"), "2026-12-01T10:05:00");
});

import { candleDays } from "../src/lib/import/mt5deals.ts";
import { unpackDay, type DayRow } from "../src/lib/engine/series.ts";
test("EA candles become one row per broker day; later copies of a minute win; junk is counted", () => {
  const { days, bad } = candleDays([{ symbol: "xauusd", bars: [
    ["2026.12.01 23:59", 4000, 4001, 3999, 4000.5, 10],
    ["2026.12.02 00:00", 4000.5, 4002, 4000, 4001, 12],
    ["2026.12.02 00:00", 4000.5, 4003, 4000, 4002, 15],
    ["2026.12.02 00:01", 4002, 4001, 4003, 4002, 1],
    ["not a time", 1, 2, 0.5, 1, 1],
  ] }]);
  assert.equal(bad, 2);
  assert.deepEqual(days.map((d) => d.day), ["2026-12-01", "2026-12-02"]);
  assert.equal(days[0].symbol, "XAUUSD");
  assert.deepEqual(days[1].bars, [[0, 4000.5, 4003, 4000, 4002, 15]]);
  assert.equal(unpackDay("2026-12-01", days[0].bars as DayRow[])[0].time, "2026-12-01T23:59:00");
});
