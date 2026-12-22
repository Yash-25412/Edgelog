"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useApp } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { CountUp, Reveal, Ring } from "@/components/Fx";
import { EquityCurve } from "@/components/EquityCurve";
import { Bars } from "@/components/Bars";
import { insights } from "@/lib/engine/insights";
import { bucketBy } from "@/lib/engine/analytics";
import { coachNote, dailyCandles, propStatus } from "@/lib/engine/review";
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
  const recent = useMemo(() => [...trades].reverse().slice(0, 6), [trades]);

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

      <section className="hero">
        <Reveal className="tile hero-main">
          <span className="lab">Net P&amp;L, after costs</span>
          <span className={"big " + cls(summary.net)}><CountUp value={summary.net} format={(n) => money(n, true)} /></span>
          <div className="chips">
            <span className="chip">{summary.trades} trades</span>
            {streak.n >= 2 && <span className={"chip " + (streak.dir > 0 ? "hot" : "cold")}>{streak.n} {streak.dir > 0 ? "wins" : "losses"} in a row</span>}
            <span className="chip">best run {summary.maxConsecutiveWins} wins, worst {summary.maxConsecutiveLosses} losses</span>
          </div>
        </Reveal>
        <Reveal i={1} className="tile"><Ring frac={summary.winRate} label={pct(summary.winRate)} sub="win rate" /></Reveal>
        <Reveal i={2} className="tile">
          <span className="lab">Profit factor</span>
          <span className="big mid"><CountUp value={summary.profitFactor} format={(n) => n.toFixed(2)} /></span>
          <span className="lab">avg R <b className={cls(summary.avgR)}><CountUp value={summary.avgR} format={(n) => n.toFixed(2)} /></b></span>
        </Reveal>
      </section>

      <section className="kpis six">
        <div className="kpi"><span>Expectancy</span><b className={cls(summary.expectancy)}>{money(summary.expectancy, true)}</b><small>per trade, after costs</small></div>
        <div className="kpi"><span>Avg R</span><b className={cls(summary.avgR)}>{num2(summary.avgR)}</b><small>{summary.rTrades} of {summary.trades} trades have a stop</small></div>
        <div className="kpi"><span>Max drawdown</span><b className="neg">{money(dd.maximal.amount)}</b><small>{dd.maximal.percent.toFixed(2)}% of peak, closed trades</small></div>
        <div className="kpi"><span>Payoff ratio</span><b>{num2(summary.payoff)}</b><small>avg win {money(summary.avgWin)} / loss {money(summary.avgLoss)}</small></div>
        <div className="kpi"><span>Gross profit / loss</span><b>{money(summary.grossProfit)}</b><small>lost {money(summary.grossLoss)}</small></div>
        <div className="kpi"><span>Longest losing run</span><b>{summary.maxConsecutiveLosses}</b><small>best winning run {summary.maxConsecutiveWins}</small></div>
      </section>

      <section className="card">
        <h2>Equity curve</h2>
        <EquityCurve start={start} points={curve} extras={extras} candles={candles} />
      </section>

      <section className="grid2">
        <div className="card coach">
          <h2>Coach note</h2>
          {coach ? (
            <>
              <p className={"coach-text " + coach.tone}>{coach.text}</p>
              {coach.confidence !== "ok" && <p className="muted tiny"><em className="conf">{coach.confidence}</em> sample: treat it as a question to test.</p>}
            </>
          ) : <p className="muted small">Nothing stands out in your reviews yet.</p>}
          <Link href="/analytics" className="small">See plan analytics</Link>
        </div>
        <div className="card">
          <h2>What your numbers say</h2>
          <ul className="insights">
            {tips.map((i, k) => (
              <li key={k} className={"ins " + i.tone} style={{ animationDelay: `${k * 90}ms` }}>
                <span className="ins-dot" />
                <span>{i.text}</span>
                {i.tab && <Link href={TAB_HREF[i.tab]} className="small ins-go">See</Link>}
              </li>
            ))}
          </ul>
          <p className="muted tiny">From your trades. A pattern on a small sample is a question to test, not a rule.</p>
        </div>
      </section>

      <section className="grid2">
        {journal && setups.length > 0 ? (
          monthSetups.length ? (
            <Bars title={`Setups in ${MONTHS[Number(ym.slice(5)) - 1]}`} note="Net per setup tagged on your trades. A trade with two setups counts in both." rows={monthSetups} />
          ) : (
            <div className="card"><h2>Setups this month</h2><p className="muted small">Tag setups when you review a trade and their results show here.</p></div>
          )
        ) : (
          <div className="card"><h2>Setups</h2><p className="muted small">Add your setups in <Link href="/strategy">Strategy</Link>, then tag them when you review.</p></div>
        )}
        <div className="card">
          <h2>Latest trades</h2>
          <ul className="latest">
            {recent.map((t) => (
              <li key={t.externalId}>
                <i className={"dot " + (t.net >= 0 ? "up" : "down")} />
                <span className="muted small">{shortStamp(t.closeTime)}</span>
                <span>{t.symbol} {t.side === "buy" ? "Long" : "Short"}</span>
                <b className={"r " + cls(t.net)}>{money(t.net, true)}</b>
                {t.dbId && <Link href={`/trades/${t.dbId}`} className="small">{isReviewed(entryOf(t)) ? "Open" : "Review"}</Link>}
              </li>
            ))}
          </ul>
          <Link href="/trades" className="small">All trades</Link>
        </div>
      </section>
    </div>
  );
}
