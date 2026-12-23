"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useApp, recall, remember } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { Bars } from "@/components/Bars";
import { bucketBy, byExitReason, byHour, byPlan, byPlanTiming, byWeekday, type Bucket } from "@/lib/engine/analytics";
import { adherence, planScore, rHistogram, scoreByWeek, scoreFrac } from "@/lib/engine/review";
import { summarize } from "@/lib/engine/stats";
import { EMOTIONS, isReviewed } from "@/lib/journal";
import type { Trade } from "@/lib/types";
import { duration, money, num2, pct } from "@/lib/format";

const cls = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "pos" : "neg");
type Tab = "plan" | "setups" | "time" | "psychology" | "risk";
const TABS: { id: Tab; label: string }[] = [
  { id: "plan", label: "Plan" },
  { id: "setups", label: "Setups" },
  { id: "time", label: "Time" },
  { id: "psychology", label: "Psychology" },
  { id: "risk", label: "Risk" },
];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const weekLabel = (w: string) => `${Number(w.slice(8))} ${SHORT[Number(w.slice(5, 7)) - 1]}`;

/** Small groups (2-3 rows) as a compact table, not one big tile per number. */
function BucketTable({ rows }: { rows: Bucket[] }) {
  return (
    <table className="btable">
      <thead><tr><th>Group</th><th className="r">Net</th><th className="r">Trades</th><th className="r">Won</th><th className="r">Avg R</th></tr></thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.key}>
            <td>{b.key}{b.confidence !== "ok" && <em className="conf">{b.confidence}</em>}</td>
            <td className={"r " + cls(b.net)}><b>{money(b.net, true)}</b></td>
            <td className="r">{b.n}</td>
            <td className="r">{pct(b.winRate)}</td>
            <td className="r">{b.avgR === null ? "–" : num2(b.avgR)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NeedJournal({ what }: { what: string }) {
  return <div className="notice info">{what} <Link href="/review">Start reviewing</Link></div>;
}

export default function AnalyticsPage() {
  const { trades, tradesLoading, journal, setups, setupNames } = useApp();
  const [tab, setTab] = useState<Tab>("plan");
  useEffect(() => {
    const h = window.location.hash.replace("#", "") as Tab;
    const saved = recall("edgelog.atab") as Tab | null;
    const t = TABS.some((x) => x.id === h) ? h : saved && TABS.some((x) => x.id === saved) ? saved : "plan";
    setTab(t);
  }, []);
  const go = (t: Tab) => { setTab(t); remember("edgelog.atab", t); history.replaceState(null, "", `#${t}`); };

  const jOf = (t: Trade) => (t.dbId && journal ? journal.get(t.dbId) : undefined);
  const conditionsOf = (id: string) => setups.find((s) => s.id === id)?.conditions ?? [];
  const reviewed = useMemo(() => trades.filter((t) => isReviewed(jOf(t))), [trades, journal]); // eslint-disable-line react-hooks/exhaustive-deps
  const adh = useMemo(() => adherence(trades, (t) => isReviewed(jOf(t)), jOf, conditionsOf), [trades, journal, setups]); // eslint-disable-line react-hooks/exhaustive-deps
  const scoreOf = (t: Trade) => (isReviewed(jOf(t)) ? scoreFrac(planScore(jOf(t), conditionsOf)) : null);
  const weeks = useMemo(() => scoreByWeek(trades, scoreOf), [trades, journal, setups]); // eslint-disable-line react-hooks/exhaustive-deps
  const bands = useMemo(() => bucketBy(trades, (t) => {
    const s = scoreOf(t);
    if (s === null) return [];
    return [s === 1 ? "Every item met" : s >= 0.75 ? "Most items (75% or more)" : s >= 0.5 ? "About half" : "Few items (under 50%)"];
  }), [trades, journal, setups]); // eslint-disable-line react-hooks/exhaustive-deps
  const mistakes = useMemo(() => bucketBy(trades, (t) => jOf(t)?.mistakes ?? []).sort((a, b) => a.net - b.net), [trades, journal]); // eslint-disable-line react-hooks/exhaustive-deps
  const bySetup = useMemo(() => bucketBy(trades, (t) => { const j = jOf(t); if (!j) return []; const named = j.setupIds.map((i) => setupNames.get(i)).filter(Boolean) as string[]; return named.length ? named : j.setup ? [j.setup] : []; }).sort((a, b) => b.net - a.net), [trades, journal, setupNames]); // eslint-disable-line react-hooks/exhaustive-deps
  const byCategory = useMemo(() => bucketBy(trades, (t) => [...new Set((jOf(t)?.setupIds ?? []).map((i) => setups.find((s) => s.id === i)?.category).filter(Boolean) as string[])]).sort((a, b) => b.net - a.net), [trades, journal, setups]); // eslint-disable-line react-hooks/exhaustive-deps
  const tags = useMemo(() => bucketBy(trades, (t) => jOf(t)?.tags ?? []).sort((a, b) => b.n - a.n), [trades, journal]); // eslint-disable-line react-hooks/exhaustive-deps
  const emotions = useMemo(() => bucketBy(trades, (t) => { const e = jOf(t)?.emotion; return e ? [String(e)] : []; }).sort((a, b) => Number(a.key) - Number(b.key)), [trades, journal]); // eslint-disable-line react-hooks/exhaustive-deps
  const holds = useMemo(() => bucketBy(trades, (t) => {
    const m = (Date.parse(t.closeTime + "Z") - Date.parse(t.openTime + "Z")) / 60_000;
    return [m <= 5 ? "5 min or less" : m <= 15 ? "5 to 15 min" : m <= 60 ? "15 to 60 min" : m <= 240 ? "1 to 4 hours" : "Over 4 hours"];
  }).sort((a, b) => ["5 min or less", "5 to 15 min", "15 to 60 min", "1 to 4 hours", "Over 4 hours"].indexOf(a.key) - ["5 min or less", "5 to 15 min", "15 to 60 min", "1 to 4 hours", "Over 4 hours"].indexOf(b.key)), [trades]);
  const hist = useMemo(() => rHistogram(trades), [trades]);
  const summary = useMemo(() => summarize(trades), [trades]);

  if (tradesLoading) return <div className="page"><div className="card muted">Loading your trades…</div></div>;

  const histMax = Math.max(1, ...hist.map((b) => b.n));
  const noJournal = journal === null;

  return (
    <div className="page">
      <PageHead title="Analytics" sub="Cuts of your results to find questions worth testing. Anything marked low or very low rests on too few trades to trust." />
      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={"tab" + (tab === t.id ? " on" : "")} onClick={() => go(t.id)}>{t.label}</button>
        ))}
      </nav>

      {tab === "plan" && (
        <div className="tabpane" key="plan">
          {noJournal ? <div className="notice">Run <b>0002_journal.sql</b> in Supabase to switch on the journal.</div> : reviewed.length === 0 ? (
            <NeedJournal what="Plan analytics come from your reviews: tick the checklist and tag mistakes on each trade." />
          ) : (
            <>
              <section className="kpis">
                <div className="kpi"><span>Reviewed</span><b>{adh.reviewed}</b><small>of {trades.length} trades</small></div>
                <div className="kpi"><span>Taken by the plan</span><b>{pct(adh.reviewed ? adh.clean / adh.reviewed : null)}</b><small>{adh.clean} reviewed trades with no mistake</small></div>
                <div className="kpi"><span>By the plan, per trade</span><b className={cls(adh.cleanAvg)}>{money(adh.cleanAvg, true)}</b><small>{money(adh.cleanNet, true)} in total</small></div>
                <div className="kpi"><span>With a mistake, per trade</span><b className={cls(adh.mistakeAvg)}>{money(adh.mistakeAvg, true)}</b><small>{adh.withMistakes} trades, {money(adh.mistakeNet, true)} in total</small></div>
                <div className="kpi"><span>Average plan score</span><b>{adh.avgScore === null ? "–" : pct(adh.avgScore)}</b><small>{adh.scored ? `${adh.scored} trades with a checklist` : "tick checklists when you review"}</small></div>
              </section>

              <section className="card">
                <h2>Plan score by week</h2>
                {weeks.length === 0 ? <p className="muted small">No checklist ticks yet. Pick setups with a checklist when you review, and tick what was really there.</p> : (
                  <div className="wk">
                    {weeks.map((w, i) => (
                      <div key={w.week} className="wk-col" title={`Week of ${w.week}: ${pct(w.avg)} over ${w.n} trades, ${money(w.net, true)}`}>
                        <span className="wk-val">{Math.round(w.avg * 100)}%</span>
                        <span className="wk-track"><i className={w.avg >= 0.75 ? "hi" : w.avg >= 0.5 ? "mid" : "lo"} style={{ height: `${Math.max(w.avg * 100, 3)}%`, animationDelay: `${i * 60}ms` }} /></span>
                        <span className="wk-lab">{weekLabel(w.week)}</span>
                        <small className={cls(w.net)}>{money(w.net, true)}</small>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="grid2">
                <Bars title="By plan score" note="Reviewed trades with a checklist, grouped by how much of it was met." rows={bands} />
                <Bars title="What mistakes cost" note="Worst first. A trade with two mistakes counts in both." rows={mistakes} />
              </div>
            </>
          )}
          <div className="pair">
            <section className="card">
              <h2>Stop and target set</h2>
              <p className="muted small bars-note">From the platform: planned means a stop loss or take profit at any point.</p>
              <BucketTable rows={byPlan(trades)} />
            </section>
            <section className="card">
              <h2>When the stop or target was set</h2>
              <p className="muted small bars-note">With the order, added after the entry filled, or never.</p>
              <BucketTable rows={byPlanTiming(trades)} />
            </section>
          </div>
        </div>
      )}

      {tab === "setups" && (
        <div className="tabpane" key="setups">
          {noJournal ? <div className="notice">Run <b>0002_journal.sql</b> in Supabase to switch on the journal.</div> : bySetup.length === 0 ? (
            <NeedJournal what="Tag setups when you review a trade and their results show here." />
          ) : (
            <>
              <Bars title="By setup" note="A trade with several setups is counted under each of them, so these rows add up to more than your total." rows={bySetup} />
              {byCategory.length > 1 && <Bars title="By setup group" note="Groups as named in your Strategy (for example level, trigger, confirmation)." rows={byCategory} />}
              {tags.length > 0 && <Bars title="By tag" rows={tags} />}
            </>
          )}
        </div>
      )}

      {tab === "time" && (
        <div className="tabpane" key="time">
          <div className="notice info">Hours and weekdays are broker (server) time, by entry.</div>
          <div className="grid2">
            <Bars title="By weekday" rows={byWeekday(trades)} />
            <Bars title="By time in the trade" rows={holds} />
          </div>
          <Bars title="By entry hour" note="Hour the trade was opened, broker time (09 = 09:00 to 09:59)." rows={byHour(trades)} label={(k) => `${k}:00`} />
        </div>
      )}

      {tab === "psychology" && (
        <div className="tabpane" key="psychology">
          {noJournal ? <div className="notice">Run <b>0002_journal.sql</b> in Supabase to switch on the journal.</div> : emotions.length === 0 && mistakes.length === 0 ? (
            <NeedJournal what="Pick how you felt and tag mistakes when you review, and this tab fills in." />
          ) : (
            <div className="grid2">
              <Bars title="By how you felt going in" rows={emotions} label={(k) => EMOTIONS[Number(k) - 1] ?? k} />
              <Bars title="By mistake" note="Worst first." rows={mistakes} />
            </div>
          )}
        </div>
      )}

      {tab === "risk" && (
        <div className="tabpane" key="risk">
          <section className="card">
            <h2>Results in R</h2>
            <p className="muted small bars-note">{summary.rTrades} of {summary.trades} trades have a stop to measure risk from. The rest are left out.</p>
            <div className="hist">
              {hist.map((b, i) => (
                <div key={b.label} className="hist-col" title={`${b.label}: ${b.n} trades, ${money(b.net, true)}`}>
                  <span className="hist-n">{b.n || ""}</span>
                  <span className="hist-track"><i className={b.hi <= 0 ? "down" : "up"} style={{ height: `${(b.n / histMax) * 100}%`, animationDelay: `${i * 40}ms` }} /></span>
                  <span className="hist-lab">{b.label}</span>
                </div>
              ))}
            </div>
          </section>
          <Bars title="By exit type" note="How each trade ended. Stop-loss exits that won are stops that had moved into profit." rows={byExitReason(trades)} />
          <div className="grid2">
            <section className="card">
              <h2>Long vs short</h2>
              <table>
                <thead><tr><th>Side</th><th className="r">Trades</th><th className="r">Win rate</th><th className="r">Net</th></tr></thead>
                <tbody>
                  <tr><td>Long (buy)</td><td className="r">{summary.long.count}</td><td className="r">{pct(summary.long.winRate)}</td><td className={"r " + cls(summary.long.net)}>{money(summary.long.net, true)}</td></tr>
                  <tr><td>Short (sell)</td><td className="r">{summary.short.count}</td><td className="r">{pct(summary.short.winRate)}</td><td className={"r " + cls(summary.short.net)}>{money(summary.short.net, true)}</td></tr>
                </tbody>
              </table>
            </section>
            <section className="card">
              <h2>Costs and timing</h2>
              <table>
                <tbody>
                  <tr><td>Commission</td><td className="r neg">{money(summary.commission)}</td></tr>
                  <tr><td>Swap</td><td className="r neg">{money(summary.swap)}</td></tr>
                  <tr><td>Average hold time</td><td className="r">{duration(summary.avgHoldSeconds)}</td></tr>
                  <tr><td>Largest win / loss</td><td className="r">{money(summary.largestWin)} / {money(summary.largestLoss)}</td></tr>
                </tbody>
              </table>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
