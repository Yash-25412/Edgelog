import type { Trade } from "../types.ts";
import { confidence, type Confidence } from "./analytics.ts";

/**
 * The review loop: which trades still need a look, the review streak, the plan score
 * from a setup's checklist, plan adherence, prop firm limits and the coach note.
 * Everything here is computed from the trades and the journal only: nothing is guessed.
 * Days are the broker day a trade closed on, as in the calendar.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const dayOf = (t: Trade) => t.closeTime.slice(0, 10);
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What the review functions need from a journal entry. */
export interface ReviewEntry {
  setupIds: string[];
  mistakes: string[];
  /** setup id -> positions in that setup's checklist that were met */
  checks: Record<string, number[]>;
}

export type IsDone = (t: Trade) => boolean;
export type EntryOf = (t: Trade) => ReviewEntry | undefined;

/** Trades still waiting for a review, newest first. */
export function reviewQueue(trades: Trade[], isDone: IsDone): Trade[] {
  return trades.filter((t) => !isDone(t)).sort((a, b) => (a.closeTime < b.closeTime ? 1 : a.closeTime > b.closeTime ? -1 : 0));
}

export interface StreakDay { date: string; trades: number; done: number }
export interface Streak {
  /** Trading days in a row, counted back from the latest, with every trade reviewed. */
  days: number;
  /** The latest trading day still has trades waiting; it does not break the streak yet. */
  pending: boolean;
  /** The last 7 trading days, oldest first. */
  recent: StreakDay[];
}

export function reviewStreak(trades: Trade[], isDone: IsDone): Streak {
  const by = new Map<string, StreakDay>();
  for (const t of trades) {
    const d = dayOf(t);
    const s = by.get(d) ?? { date: d, trades: 0, done: 0 };
    s.trades++;
    if (isDone(t)) s.done++;
    by.set(d, s);
  }
  const days = [...by.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const full = (s: StreakDay) => s.done === s.trades;
  let i = days.length - 1;
  let pending = false;
  if (i >= 0 && !full(days[i])) { pending = true; i--; }
  let n = 0;
  for (; i >= 0 && full(days[i]); i--) n++;
  return { days: n, pending, recent: days.slice(-7) };
}

export interface Score { ticked: number; total: number }

/** Share of checklist items met, over every setup tagged on the trade. Null when the tagged setups have no checklist. */
export function planScore(e: ReviewEntry | undefined, conditionsOf: (setupId: string) => string[]): Score | null {
  if (!e) return null;
  let ticked = 0, total = 0;
  for (const id of e.setupIds) {
    const n = conditionsOf(id).length;
    if (!n) continue;
    total += n;
    ticked += new Set((e.checks[id] ?? []).filter((k) => k >= 0 && k < n)).size;
  }
  return total ? { ticked, total } : null;
}

export const scoreFrac = (s: Score | null) => (s ? s.ticked / s.total : null);

export interface Adherence {
  reviewed: number;
  clean: number;
  withMistakes: number;
  cleanNet: number;
  mistakeNet: number;
  cleanAvg: number | null;
  mistakeAvg: number | null;
  /** Average plan score over reviewed trades that have a checklist. */
  avgScore: number | null;
  scored: number;
}

/** Plan adherence over reviewed trades: a clean trade has no mistakes ticked. */
export function adherence(trades: Trade[], isDone: IsDone, entryOf: EntryOf, conditionsOf: (id: string) => string[]): Adherence {
  const done = trades.filter(isDone);
  const clean = done.filter((t) => !(entryOf(t)?.mistakes.length));
  const bad = done.filter((t) => (entryOf(t)?.mistakes.length ?? 0) > 0);
  const sum = (ts: Trade[]) => r2(ts.reduce((s, t) => s + t.net, 0));
  const scores = done.map((t) => scoreFrac(planScore(entryOf(t), conditionsOf))).filter((x): x is number => x !== null);
  return {
    reviewed: done.length,
    clean: clean.length,
    withMistakes: bad.length,
    cleanNet: sum(clean),
    mistakeNet: sum(bad),
    cleanAvg: clean.length ? r2(sum(clean) / clean.length) : null,
    mistakeAvg: bad.length ? r2(sum(bad) / bad.length) : null,
    avgScore: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 1000) / 1000 : null,
    scored: scores.length,
  };
}

/** Monday of the week a "YYYY-MM-DD" date falls in. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

export interface WeekScore { week: string; avg: number; n: number; net: number }

/** Average plan score per week (weeks start Monday), oldest first. Only trades with a score count. */
export function scoreByWeek(trades: Trade[], scoreOf: (t: Trade) => number | null): WeekScore[] {
  const g = new Map<string, { s: number; n: number; net: number }>();
  for (const t of trades) {
    const s = scoreOf(t);
    if (s === null) continue;
    const w = weekStart(dayOf(t));
    const x = g.get(w) ?? { s: 0, n: 0, net: 0 };
    x.s += s; x.n++; x.net += t.net;
    g.set(w, x);
  }
  return [...g].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([week, x]) => ({ week, avg: Math.round((x.s / x.n) * 1000) / 1000, n: x.n, net: r2(x.net) }));
}

export interface DayCandle { date: string; open: number; high: number; low: number; close: number; trades: number }

/** Daily candles of the account balance from closed trades: open is the balance before the day's first close. */
export function dailyCandles(start: number, curve: { time: string; balance: number }[]): DayCandle[] {
  const out: DayCandle[] = [];
  let prev = start;
  for (const p of curve) {
    const d = p.time.slice(0, 10);
    let c = out[out.length - 1];
    if (!c || c.date !== d) {
      c = { date: d, open: prev, high: prev, low: prev, close: prev, trades: 0 };
      out.push(c);
    }
    c.close = p.balance;
    c.high = Math.max(c.high, p.balance);
    c.low = Math.min(c.low, p.balance);
    c.trades++;
    prev = p.balance;
  }
  return out.map((c) => ({ ...c, open: r2(c.open), high: r2(c.high), low: r2(c.low), close: r2(c.close) }));
}

export interface Limits { dailyLoss: number | null; maxLoss: number | null; profitTarget: number | null }
export interface PropStatus {
  balance: number;
  /** Latest broker day with a closed trade. */
  lastDay: string | null;
  lastDayNet: number;
  /** Share of the daily loss limit used on lastDay (0 when that day was green). */
  dailyUsed: number | null;
  /** Balance at which the max loss limit is hit (static, from the starting balance). */
  floor: number | null;
  roomToFloor: number | null;
  maxUsed: number | null;
  targetProgress: number | null;
  targetLeft: number | null;
}

/**
 * Where the account stands against prop firm limits, from closed trades only.
 * The firm's own dashboard (equity, open trades, its reset time) is the one that counts.
 */
export function propStatus(start: number, trades: Trade[], l: Limits): PropStatus {
  const net = trades.reduce((s, t) => s + t.net, 0);
  const balance = r2(start + net);
  const lastDay = trades.length ? trades.map(dayOf).reduce((a, b) => (b > a ? b : a)) : null;
  const lastDayNet = r2(trades.filter((t) => dayOf(t) === lastDay).reduce((s, t) => s + t.net, 0));
  const pos = (v: number | null) => (v !== null && v > 0 ? v : null);
  const dl = pos(l.dailyLoss), ml = pos(l.maxLoss), pt = pos(l.profitTarget);
  const floor = ml === null ? null : r2(start - ml);
  return {
    balance,
    lastDay,
    lastDayNet,
    dailyUsed: dl === null ? null : Math.max(0, -lastDayNet) / dl,
    floor,
    roomToFloor: floor === null ? null : r2(balance - floor),
    maxUsed: ml === null ? null : Math.min(Math.max(0, start - balance) / ml, 1),
    targetProgress: pt === null ? null : (balance - start) / pt,
    targetLeft: pt === null ? null : r2(Math.max(0, start + pt - balance)),
  };
}

export interface Coach { text: string; tone: "good" | "bad" | "info"; confidence: Confidence }

/**
 * One plain sentence worth acting on, from the journal. Says nothing it cannot back up:
 * it needs at least 5 trades on each side of a comparison.
 */
export function coachNote(trades: Trade[], isDone: IsDone, entryOf: EntryOf, setupName: (id: string) => string | undefined): Coach | null {
  const done = trades.filter(isDone);
  const bad = done.filter((t) => (entryOf(t)?.mistakes.length ?? 0) > 0);
  const clean = done.filter((t) => !(entryOf(t)?.mistakes.length));
  if (bad.length >= 5 && clean.length >= 5) {
    const bn = r2(bad.reduce((s, t) => s + t.net, 0)), cn = r2(clean.reduce((s, t) => s + t.net, 0));
    const cost = new Map<string, { net: number; n: number }>();
    for (const t of bad) for (const m of new Set(entryOf(t)!.mistakes)) {
      const x = cost.get(m) ?? { net: 0, n: 0 };
      x.net += t.net; x.n++;
      cost.set(m, x);
    }
    const worst = [...cost].sort((a, b) => a[1].net - b[1].net)[0];
    const n = Math.min(bad.length, clean.length);
    const tail = worst && worst[1].net < 0 ? ` The costliest mistake is “${worst[0]}”: ${sign(r2(worst[1].net))} over ${worst[1].n} ${worst[1].n === 1 ? "trade" : "trades"}.` : "";
    return {
      text: `Trades you took by the plan made ${sign(cn)} over ${clean.length}; trades with a mistake made ${sign(bn)} over ${bad.length}.${tail}`,
      tone: bn < cn ? "bad" : "info",
      confidence: confidence(n),
    };
  }
  const by = new Map<string, Trade[]>();
  for (const t of done) for (const id of new Set(entryOf(t)?.setupIds ?? [])) {
    const name = setupName(id);
    if (!name) continue;
    by.set(name, [...(by.get(name) ?? []), t]);
  }
  const ranked = [...by].filter(([, ts]) => ts.length >= 5).map(([k, ts]) => ({ k, n: ts.length, net: r2(ts.reduce((s, t) => s + t.net, 0)) })).sort((a, b) => b.net - a.net);
  if (ranked.length && ranked[0].net > 0) {
    const b = ranked[0];
    return { text: `${b.k} is your best setup so far: ${sign(b.net)} over ${b.n} trades.`, tone: "good", confidence: confidence(b.n) };
  }
  if (done.length < 10) {
    return { text: `Review your trades and tag mistakes. After 10 reviews this note starts comparing trades taken by the plan with the rest (${done.length} so far).`, tone: "info", confidence: "very low" };
  }
  return null;
}

export interface RBin { label: string; lo: number; hi: number; n: number; net: number }

/** Results in R, in half-R bins from below −2R to above +3R. Trades without a stop are left out. */
export function rHistogram(trades: Trade[]): RBin[] {
  const edges = [-Infinity, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3, Infinity];
  const label = (lo: number, hi: number) => (lo === -Infinity ? `< ${hi}R` : hi === Infinity ? `> +${lo}R` : `${lo > 0 ? "+" : ""}${lo} to ${hi > 0 ? "+" : ""}${hi}`);
  const bins: RBin[] = edges.slice(0, -1).map((lo, i) => ({ label: label(lo, edges[i + 1]), lo, hi: edges[i + 1], n: 0, net: 0 }));
  for (const t of trades) {
    if (t.rMultiple === null) continue;
    const b = bins.find((x) => t.rMultiple! >= x.lo && t.rMultiple! < x.hi) ?? bins[bins.length - 1];
    b.n++;
    b.net = r2(b.net + t.net);
  }
  return bins;
}
