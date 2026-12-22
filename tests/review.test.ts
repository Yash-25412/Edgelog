import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adherence, coachNote, dailyCandles, planScore, propStatus, reviewQueue, reviewStreak, rHistogram, scoreByWeek, weekStart,
  type ReviewEntry,
} from "../src/lib/engine/review.ts";
import { equityCurve } from "../src/lib/engine/stats.ts";
import type { Trade } from "../src/lib/types.ts";

let seq = 0;
function tr(close: string, net: number, r: number | null = null): Trade {
  seq++;
  return {
    externalId: String(seq), dbId: "db" + seq, symbol: "XAUUSD", side: "buy", volume: 1,
    openTime: close.slice(0, 11) + "09:00:00", openPrice: 1, sl: null, tp: null, initialSl: null, initialTp: null,
    closeTime: close, closePrice: 1, commission: 0, swap: 0, profit: net, net, exits: [], exitReason: "manual",
    riskMoney: null, rMultiple: r,
  };
}

test("queue holds unreviewed trades, newest first", () => {
  const a = tr("2026-12-01T10:00:00", 10), b = tr("2026-12-02T10:00:00", -5), c = tr("2026-12-02T11:00:00", 7);
  const done = new Set([b.dbId]);
  const q = reviewQueue([a, b, c], (t) => done.has(t.dbId));
  assert.deepEqual(q.map((t) => t.dbId), [c.dbId, a.dbId]);
});

test("streak counts fully reviewed days back from the latest; an open latest day does not break it", () => {
  const ts = [tr("2026-12-01T10:00:00", 1), tr("2026-12-02T10:00:00", 1), tr("2026-12-03T10:00:00", 1), tr("2026-12-03T12:00:00", 1), tr("2026-12-04T10:00:00", 1)];
  const done = new Set(ts.slice(1, 4).map((t) => t.dbId)); // 2nd and 3rd fully, 4th open, 1st open
  const s = reviewStreak(ts, (t) => done.has(t.dbId));
  assert.equal(s.days, 2);
  assert.equal(s.pending, true);
  assert.equal(s.recent.length, 4);
  assert.deepEqual(s.recent[2], { date: "2026-12-03", trades: 2, done: 2 });
  const all = reviewStreak(ts, () => true);
  assert.equal(all.days, 4);
  assert.equal(all.pending, false);
  assert.equal(reviewStreak([], () => true).days, 0);
});

test("plan score counts ticked checklist items over the tagged setups, ignoring bad positions", () => {
  const conds: Record<string, string[]> = { s1: ["a", "b", "c", "d"], s2: ["x", "y"], s3: [] };
  const of = (id: string) => conds[id] ?? [];
  const e: ReviewEntry = { setupIds: ["s1", "s2", "s3"], mistakes: [], checks: { s1: [0, 2, 2, 9], s2: [1] } };
  assert.deepEqual(planScore(e, of), { ticked: 3, total: 6 });
  assert.equal(planScore({ setupIds: ["s3"], mistakes: [], checks: {} }, of), null);
  assert.equal(planScore(undefined, of), null);
});

test("adherence splits reviewed trades into clean and with mistakes", () => {
  const ts = [tr("2026-12-01T10:00:00", 50), tr("2026-12-01T11:00:00", -30), tr("2026-12-02T10:00:00", 20), tr("2026-12-02T11:00:00", 99)];
  const j = new Map<string, ReviewEntry>([
    [ts[0].dbId!, { setupIds: ["s"], mistakes: [], checks: { s: [0, 1] } }],
    [ts[1].dbId!, { setupIds: ["s"], mistakes: ["Moved stop"], checks: { s: [0] } }],
    [ts[2].dbId!, { setupIds: [], mistakes: [], checks: {} }],
  ]);
  const a = adherence(ts, (t) => j.has(t.dbId!), (t) => j.get(t.dbId!), () => ["c1", "c2"]);
  assert.equal(a.reviewed, 3);
  assert.equal(a.clean, 2);
  assert.equal(a.cleanNet, 70);
  assert.equal(a.mistakeNet, -30);
  assert.equal(a.avgScore, 0.75);
  assert.equal(a.scored, 2);
});

test("weeks start on Monday and scores average per week", () => {
  assert.equal(weekStart("2026-12-06"), "2026-11-30"); // Sunday
  assert.equal(weekStart("2026-12-07"), "2026-12-07"); // Monday
  const ts = [tr("2026-12-01T10:00:00", 10), tr("2026-12-03T10:00:00", -4), tr("2026-12-08T10:00:00", 5)];
  const w = scoreByWeek(ts, (t) => (t.net > 0 ? 1 : 0.5));
  assert.deepEqual(w, [{ week: "2026-11-30", avg: 0.75, n: 2, net: 6 }, { week: "2026-12-07", avg: 1, n: 1, net: 5 }]);
});

test("daily balance candles open at the previous close", () => {
  const ts = [tr("2026-12-01T10:00:00", 100), tr("2026-12-01T11:00:00", -250), tr("2026-12-02T10:00:00", 40)];
  const c = dailyCandles(1000, equityCurve(1000, ts));
  assert.deepEqual(c[0], { date: "2026-12-01", open: 1000, high: 1100, low: 850, close: 850, trades: 2 });
  assert.deepEqual(c[1], { date: "2026-12-02", open: 850, high: 890, low: 850, close: 890, trades: 1 });
});

test("prop status from closed trades against the limits", () => {
  const ts = [tr("2026-12-01T10:00:00", 300), tr("2026-12-02T10:00:00", -150), tr("2026-12-02T12:00:00", -50)];
  const p = propStatus(10000, ts, { dailyLoss: 500, maxLoss: 1000, profitTarget: 800 });
  assert.equal(p.balance, 10100);
  assert.equal(p.lastDay, "2026-12-02");
  assert.equal(p.lastDayNet, -200);
  assert.equal(p.dailyUsed, 0.4);
  assert.equal(p.floor, 9000);
  assert.equal(p.roomToFloor, 1100);
  assert.equal(p.maxUsed, 0);
  assert.equal(p.targetProgress, 0.125);
  assert.equal(p.targetLeft, 700);
  const none = propStatus(10000, ts, { dailyLoss: null, maxLoss: 0, profitTarget: null });
  assert.equal(none.dailyUsed, null);
  assert.equal(none.floor, null);
  assert.equal(none.targetProgress, null);
});

test("coach note only compares when both sides have 5 trades", () => {
  const ts = Array.from({ length: 12 }, (_, i) => tr(`2026-12-${String(i + 1).padStart(2, "0")}T10:00:00`, i < 6 ? 40 : -25));
  const entry = (t: Trade): ReviewEntry => ({ setupIds: ["s"], mistakes: t.net < 0 ? ["Chased entry"] : [], checks: {} });
  const n = coachNote(ts, () => true, entry, () => "Sweep");
  assert.ok(n && /made \+240\.00 over 6/.test(n.text) && /Chased entry.*−150\.00 over 6/.test(n.text), n?.text);
  assert.equal(n!.tone, "bad");
  const few = coachNote(ts.slice(0, 4), () => true, (t) => ({ setupIds: [], mistakes: [], checks: {} }), () => undefined);
  assert.ok(few && few.tone === "info" && /4 so far/.test(few.text));
  const best = coachNote(ts, () => true, () => ({ setupIds: ["s"], mistakes: [], checks: {} }), () => "Sweep");
  assert.ok(best && /Sweep is your best setup/.test(best.text));
});

test("R histogram bins every trade with a stop exactly once", () => {
  const ts = [tr("2026-12-01T10:00:00", -100, -1), tr("2026-12-01T11:00:00", 250, 2.5), tr("2026-12-01T12:00:00", 5, null), tr("2026-12-01T13:00:00", -300, -3), tr("2026-12-01T14:00:00", 500, 5)];
  const h = rHistogram(ts);
  assert.equal(h.reduce((s, b) => s + b.n, 0), 4);
  assert.equal(h.find((b) => b.label === "-1 to -0.5")!.n, 1);
  assert.equal(h[0].n, 1);
  assert.equal(h[h.length - 1].n, 1);
});
