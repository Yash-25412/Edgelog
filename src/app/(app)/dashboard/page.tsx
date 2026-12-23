"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useApp } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { CountUp, Ring } from "@/components/Fx";
import { EquityCurve } from "@/components/EquityCurve";
import { insights } from "@/lib/engine/insights";
import { bucketBy } from "@/lib/engine/analytics";
import { adherence, coachNote, dailyCandles, propStatus } from "@/lib/engine/review";
import { summarize, drawdown, equityCurve } from "@/lib/engine/stats";
import { isReviewed } from "@/lib/journal";
import type { Trade } from "@/lib/types";
import { money, num2, pct, shortStamp } from "@/lib/format";

const cls = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "pos" : "neg");
const TAB_HREF: Record<string, string> = { edge: "/analytics", calendar: "/calendar", trades: "/trades" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** A small win-rate ring that sits beside its number instead of under it. */
function MiniRing({ frac }: { frac: number }) {
  const r = 19, c = 2 * Math.PI * r, f = Math.max(0, Math.min(frac, 1));
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" className="mini-ring" aria-hidden>
      <circle cx="24" cy="24" r={r} fill="none" stroke="rgba(148,163,184,.14)" strokeWidth="5" />
      <circle cx="24" cy="24" r={r} fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 24 24)" className="mini-ring-arc" />
    </svg>
  );
}

function Meter({ label, used, text, warnAt = 0.6 }: { label: string; used: number; text: string; warnAt?: number }) {
  const f = Math.max(0, Math.min(used, 1));
  const tone = f >= 0.85 ? "bad" : f >= warnAt ? "warn" : "ok";
  return (
    <div className="meter">
      <div className="meter-top"><span>{label}</span><b>{text}</b></div>
      <span className="meter-track"><i className={tone} style={{ width: `${Math.max(f * 100, 1.5)}%` }} /></span>
    </div>
  );
}

function PlanCard() {
  const { has0010, dayNotes, saveDayNote } = useApp();
  const today = localDay();
  const saved = dayNotes.get(today)?.plan ?? "";
  const [text, setText] = useState(saved);
  const [editing, setEditing] = useState(!saved);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setText(saved); setEditing(!saved); }, [saved]);
  const label = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
  return (
    <section className="card today plan">
      <div className="today-head"><h2>Plan for today</h2><span className="muted small">{label}</span></div>
      {!has0010 ? (
        <p className="muted small">Write a plan before each session and a lesson after it. Run <b>0010_review.sql</b> in Supabase to switch this on.</p>
      ) : editing ? (
        <form onSubmit={async (e) => { e.preventDefault(); const err = await saveDayNote(today, { plan: text }); setMsg(err); if (!err) setEditing(!text.trim()); }}>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Levels I am watching, what I need to see before I enter, my max loss for the day…" />
          <div className="row-btns"><button className="sm primary" disabled={!text.trim() && !saved}>Save plan</button>{saved && <button type="button" className="link" onClick={() => { setText(saved); setEditing(false); }}>Cancel</button>}</div>
          {msg && <div className="notice bad">{msg}</div>}
        </form>
      ) : (
        <>
          <p className="plan-text">{saved}</p>
          <button type="button" className="link" onClick={() => setEditing(true)}>Edit plan</button>
        </>
      )}
    </section>
  );
}

function LimitsCard({ trades, start }: { trades: Trade[]; start: number }) {
  const { account, selected, has0010, accounts } = useApp();
  if (selected === "all" && accounts.length > 1) {
    return (
      <section className="card today">
        <h2>Prop firm limits</h2>
        <p className="muted small">Pick one account in the menu to see where it stands against its limits.</p>
      </section>
    );
  }
  const a = account ?? accounts[0];
  const set = a && (a.dailyLossLimit || a.maxLossLimit || a.profitTarget);
  if (!a || !set) {
    return (
      <section className="card today">
        <h2>Prop firm limits</h2>
        <p className="muted small">{has0010 ? "Add your firm's daily loss, max loss and profit target to track them here." : "Run 0010_review.sql in Supabase, then add your firm's daily loss, max loss and profit target."}</p>
        {has0010 && <Link href="/data#limits" className="linkbtn sm">Add limits</Link>}
      </section>
    );
  }
  const p = propStatus(start, trades, { dailyLoss: a.dailyLossLimit, maxLoss: a.maxLossLimit, profitTarget: a.profitTarget });
  return (
    <section className="card today limits">
      <div className="today-head"><h2>{a.name}</h2><Link href="/data#limits" className="small">Limits</Link></div>
      <div className="limits-body">
        {p.targetProgress !== null && (
          <Ring frac={Math.max(0, Math.min(p.targetProgress, 1))} label={`${Math.round(p.targetProgress * 100)}%`} sub="of target" />
        )}
        <div className="meters">
          {p.targetLeft !== null && <div className="meter-top"><span>Profit target</span><b>{p.targetLeft > 0 ? `${money(p.targetLeft)} to go` : "Reached"}</b></div>}
          {p.dailyUsed !== null && p.lastDay && <Meter label={`Daily loss, ${shortStamp(p.lastDay + "T00:00:00").slice(0, -6)}`} used={p.dailyUsed} text={p.lastDayNet < 0 ? `lost ${money(-p.lastDayNet)} of ${money(a.dailyLossLimit)}` : "green day"} />}
          {p.maxUsed !== null && p.roomToFloor !== null && <Meter label="Max loss" used={p.maxUsed} text={`${money(p.roomToFloor)} left`} />}
        </div>
      </div>
      <p className="muted tiny">Closed trades only. Your firm&apos;s own dashboard (open trades, equity, reset time) is the one that counts.</p>
    </section>
  );
}

export default function Dashboard() {
  const { trades, tradesLoading, journal, journalReady, start, queue, setups, setupNames } = useApp();

  const summary = useMemo(() => summarize(trades), [trades]);
  const curve = useMemo(() => equityCurve(start, trades), [start, trades]);
  const candles = useMemo(() => dailyCandles(start, curve), [start, curve]);
  const extras = useMemo(() => {
    const by = new Map<string, Trade>(trades.map((t) => [t.externalId, t] as [string, Trade]));
    return curve.map((c) => { const t = by.get(c.tradeId); return { symbol: t?.symbol ?? "", side: t?.side ?? "", net: t?.net ?? 0 }; });
  }, [curve, trades]);
  const dd = useMemo(() => drawdown([start, ...curve.map((c) => c.balance)]), [start, curve]);
  const streak = useMemo(() => {
    let n = 0, dir = 0;
    for (let i = trades.length - 1; i >= 0; i--) {
      const d = trades[i].net > 0 ? 1 : trades[i].net < 0 ? -1 : 0;
      if (d === 0) break;
      if (dir === 0) dir = d;
      if (d !== dir) break;
      n++;
    }
    return { n, dir };
  }, [trades]);
  const tips = useMemo(() => insights(trades), [trades]);
  const entryOf = (t: Trade) => (t.dbId && journal ? journal.get(t.dbId) : undefined);
  const coach = useMemo(
    () => (journal ? coachNote(trades, (t) => isReviewed(entryOf(t)), entryOf, (id) => setupNames.get(id)) : null),
    [trades, journal, setupNames], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ym = trades.at(-1)?.closeTime.slice(0, 7) ?? "";
  const monthSetups = useMemo(() => {
    if (!journal || !ym) return [];
    return bucketBy(trades.filter((t) => t.closeTime.startsWith(ym)), (t) => (entryOf(t)?.setupIds ?? []).map((i) => setupNames.get(i)).filter(Boolean) as string[]).sort((a, b) => b.net - a.net);
  }, [trades, journal, setupNames, ym]); // eslint-disable-line react-hooks/exhaustive-deps
  const recent = useMemo(() => [...trades].reverse().slice(0, 5), [trades]);
  const adh = useMemo(
    () => (journal ? adherence(trades, (t) => isReviewed(entryOf(t)), entryOf, (id) => setups.find((x) => x.id === id)?.conditions ?? []) : null),
    [trades, journal, setups], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const vsMax = Math.max(Math.abs(adh?.cleanAvg ?? 0), Math.abs(adh?.mistakeAvg ?? 0), 0.01);
  const setupMax = Math.max(...monthSetups.map((b) => Math.abs(b.net)), 0.01);

  if (tradesLoading || !journalReady) return <div className="page"><div className="card muted">Loading your trades…</div></div>;

  if (!trades.length) {
    return (
      <div className="page">
        <PageHead title={greeting()} sub="Your journal is empty. Bring in your trades to start." />
        <section className="card welcome">
          <h2>Three ways to add trades</h2>
          <div className="welcome-grid">
            <Link href="/data#sync" className="welcome-item"><b>Connect MT5</b><span className="muted small">Trades and candles sync by themselves every few minutes.</span></Link>
            <Link href="/data#import" className="welcome-item"><b>Import a report</b><span className="muted small">Upload an MT5 history report (.xlsx). Safe to repeat.</span></Link>
            <Link href="/data#manual" className="welcome-item"><b>Log a trade by hand</b><span className="muted small">For trades from any other platform.</span></Link>
          </div>
        </section>
      </div>
    );
  }

  const last = trades[trades.length - 1];
  return (
    <div className="page">
      <PageHead title={greeting()} sub={<>{summary.trades} trades. Latest closed {shortStamp(last.closeTime)}, broker time.</>}>
        <Link href="/data#manual" className="linkbtn">Log a trade</Link>
        <Link href="/review" className="linkbtn primary">Review trades</Link>
      </PageHead>

      <div className="today-row">
        <section className={"card today queue" + (queue.length ? " waiting" : "")}>
          <div className="today-head"><h2>{journal === null ? "Review" : queue.length ? `${queue.length} ${queue.length === 1 ? "trade" : "trades"} to review` : "All caught up"}</h2></div>
          {journal === null ? (
            <p className="muted small">Run <b>0002_journal.sql</b> in Supabase to switch on the journal.</p>
          ) : queue.length ? (
            <>
              <ul className="q-list">
                {queue.slice(0, 3).map((t) => (
                  <li key={t.externalId}>
                    <i className={"dot " + (t.net >= 0 ? "up" : "down")} />
                    <span>{t.symbol} {t.side === "buy" ? "long" : "short"}</span>
                    <span className="muted small">{shortStamp(t.closeTime)}</span>
                    <b className={cls(t.net)}>{money(t.net, true)}</b>
                  </li>
                ))}
              </ul>
              <Link href="/review" className="linkbtn primary sm">Start review</Link>
            </>
          ) : (
            <p className="muted small">Every trade has a review. New trades land here as they close.</p>
          )}
        </section>
        <PlanCard />
        <LimitsCard trades={trades} start={start} />
      </div>

      <section className="card perf" aria-label="Performance">
        <div className="perf-cell perf-main">
          <span className="lab">Net P&amp;L, after costs</span>
          <span className={"perf-big " + cls(summary.net)}><CountUp value={summary.net} format={(n) => money(n, true)} /></span>
          <span className="sub">
            {summary.trades} trades
            {streak.n >= 2 && <> · <b className={streak.dir > 0 ? "pos" : "neg"}>{streak.n} {streak.dir > 0 ? "wins" : "losses"} in a row</b></>}
          </span>
          <span className="sub">Best run {summary.maxConsecutiveWins} wins, worst {summary.maxConsecutiveLosses} losses</span>
        </div>
        <div className="perf-cell perf-ring">
          <MiniRing frac={summary.winRate ?? 0} />
          <span>
            <span className="lab">Win rate</span>
            <b>{pct(summary.winRate)}</b>
            <span className="sub">{summary.wins} of {summary.trades} won</span>
          </span>
        </div>
        <div className="perf-cell">
          <span className="lab">Profit factor</span>
          <b>{num2(summary.profitFactor)}</b>
          <span className="sub">won {money(summary.grossProfit)}, lost {money(Math.abs(summary.grossLoss))}</span>
        </div>
        <div className="perf-cell">
          <span className="lab">Expectancy</span>
          <b className={cls(summary.expectancy)}>{money(summary.expectancy, true)}</b>
          <span className="sub">per trade, after costs</span>
        </div>
        <div className="perf-cell">
          <span className="lab">Average R</span>
          <b className={cls(summary.avgR)}>{num2(summary.avgR)}</b>
          <span className="sub">{summary.rTrades} of {summary.trades} have a stop</span>
        </div>
        <div className="perf-cell">
          <span className="lab">Max drawdown</span>
          <b className="neg">{money(dd.maximal.amount)}</b>
          <span className="sub">{dd.maximal.percent.toFixed(2)}% from the peak</span>
        </div>
        <div className="perf-cell">
          <span className="lab">Payoff ratio</span>
          <b>{num2(summary.payoff)}</b>
          <span className="sub">avg win {money(summary.avgWin)}, loss {money(summary.avgLoss === null ? null : Math.abs(summary.avgLoss))}</span>
        </div>
      </section>

      <section className="card">
        <div className="card-head"><h2>Equity curve</h2></div>
        <EquityCurve start={start} points={curve} extras={extras} candles={candles} />
      </section>

      <div className="pair">
        <section className="card">
          <div className="card-head"><h2>What your numbers say</h2><Link href="/analytics" className="small">Analytics</Link></div>
          <ul className="rows">
            {tips.slice(0, 5).map((i, k) => (
              <li key={k} className={"ins " + i.tone} style={{ animationDelay: `${k * 70}ms` }}>
                <span className="ins-dot" />
                <span className="ins-text">{i.text}</span>
                {i.tab && <Link href={TAB_HREF[i.tab]} className="small ins-go">See</Link>}
              </li>
            ))}
          </ul>
          <p className="muted tiny card-foot">A pattern on a small sample is a question to test, not a rule.</p>
        </section>
        <section className="card">
          <div className="card-head"><h2>Latest trades</h2><Link href="/trades" className="small">All trades</Link></div>
          <ul className="rows">
            {recent.slice(0, 5).map((t) => (
              <li key={t.externalId}>
                <Link href={t.dbId ? (isReviewed(entryOf(t)) ? `/trades/${t.dbId}` : `/review?trade=${t.dbId}`) : "/trades"} className="trow">
                  <i className={"dot " + (t.net >= 0 ? "up" : "down")} />
                  <span className="muted">{shortStamp(t.closeTime)}</span>
                  <span>{t.symbol} {t.side === "buy" ? "long" : "short"}</span>
                  <b className={cls(t.net)}>{money(t.net, true)}</b>
                  <span className={isReviewed(entryOf(t)) ? "rv-done" : "rv-todo"}>{isReviewed(entryOf(t)) ? "Reviewed" : "Review"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="pair fixed">
        <section className="card coach">
          <div className="card-head"><h2>Coach note</h2><Link href="/analytics#plan" className="small">Plan analytics</Link></div>
          <div className="card-body">
            {coach ? <p className={"coach-text " + coach.tone}>{coach.text}</p> : <p className="muted small">Nothing stands out in your reviews yet.</p>}
            {adh && adh.clean > 0 && adh.withMistakes > 0 && (
              <div className="vs">
                {[{ k: "By the plan", v: adh.cleanAvg!, n: adh.clean }, { k: "With a mistake", v: adh.mistakeAvg!, n: adh.withMistakes }].map((r) => (
                  <div key={r.k} className="vs-row">
                    <span>{r.k}</span>
                    <span className="vs-track"><i className={r.v >= 0 ? "up" : "down"} style={{ width: `${(Math.abs(r.v) / vsMax) * 100}%` }} /></span>
                    <b className={cls(r.v)}>{money(r.v, true)}</b>
                    <small className="muted">{r.n}</small>
                  </div>
                ))}
                <p className="muted tiny">Average result per reviewed trade{coach && coach.confidence !== "ok" ? `. ${coach.confidence[0].toUpperCase() + coach.confidence.slice(1)} sample: treat it as a question to test.` : "."}</p>
              </div>
            )}
          </div>
        </section>
        <section className="card">
          <div className="card-head"><h2>{ym ? `Setups in ${MONTHS[Number(ym.slice(5)) - 1]}` : "Setups this month"}</h2><Link href="/analytics#setups" className="small">All setups</Link></div>
          <div className="card-body">
            {!journal || setups.length === 0 ? (
              <div className="empty-mini"><p className="muted small">Add your setups in Strategy, then tag them when you review a trade.</p><Link href="/strategy" className="linkbtn sm">Open strategy</Link></div>
            ) : monthSetups.length === 0 ? (
              <div className="empty-mini"><p className="muted small">No setups tagged on this month&apos;s trades yet. Tag them as you review.</p><Link href="/review" className="linkbtn sm">Start review</Link></div>
            ) : (
              <div className="vs">
                {monthSetups.map((b) => (
                  <div key={b.key} className="vs-row" title={`${b.key}: ${b.n} trades, ${pct(b.winRate)} won`}>
                    <span className="vs-name">{b.key}</span>
                    <span className="vs-track"><i className={b.net >= 0 ? "up" : "down"} style={{ width: `${(Math.abs(b.net) / setupMax) * 100}%` }} /></span>
                    <b className={cls(b.net)}>{money(b.net, true)}</b>
                    <small className="muted">{b.n}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
