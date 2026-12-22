"use client";

import { useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { useApp, recall, remember } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { TradesTable } from "@/components/TradesTable";
import { rowToChart } from "@/lib/charts";
import { chartFromCandles } from "@/lib/candlewindow";
import type { ChartWindow } from "@/lib/engine/chartwindow";
import { isReviewed } from "@/lib/journal";
import type { Trade } from "@/lib/types";
import { shortStamp } from "@/lib/format";

type View = "all" | "todo" | "mistakes" | "clean" | "wins" | "losses";
const VIEWS: { id: View; label: string }[] = [
  { id: "all", label: "All" },
  { id: "todo", label: "Not reviewed" },
  { id: "mistakes", label: "With mistakes" },
  { id: "clean", label: "Reviewed, no mistakes" },
  { id: "wins", label: "Winners" },
  { id: "losses", label: "Losers" },
];

export default function TradesPage() {
  const { trades, tradesLoading, journal, chartIds, setups, setupNames, dropTrade, setError } = useApp();
  const [view, setView] = useState<View>(() => (recall("edgelog.view") as View) || "all");
  const [setup, setSetup] = useState("");
  const chartCache = useRef(new Map<string, ChartWindow | null>());

  const jOf = (t: Trade) => (t.dbId && journal ? journal.get(t.dbId) : undefined);
  const counts = useMemo(() => {
    const c: Record<View, number> = { all: trades.length, todo: 0, mistakes: 0, clean: 0, wins: 0, losses: 0 };
    for (const t of trades) {
      const j = jOf(t);
      if (!isReviewed(j)) c.todo++;
      else if (j!.mistakes.length) c.mistakes++;
      else c.clean++;
      if (t.net > 0) c.wins++;
      if (t.net < 0) c.losses++;
    }
    return c;
  }, [trades, journal]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => trades.filter((t) => {
    const j = jOf(t);
    if (setup && !(j?.setupIds ?? []).includes(setup)) return false;
    switch (view) {
      case "todo": return !isReviewed(j);
      case "mistakes": return isReviewed(j) && (j?.mistakes.length ?? 0) > 0;
      case "clean": return isReviewed(j) && !(j?.mistakes.length);
      case "wins": return t.net > 0;
      case "losses": return t.net < 0;
      default: return true;
    }
  }), [trades, journal, view, setup]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadChart(dbId: string): Promise<ChartWindow | null> {
    if (chartCache.current.has(dbId)) return chartCache.current.get(dbId) ?? null;
    const { data } = await getSupabase().from("trade_charts").select("*").eq("trade_id", dbId).maybeSingle();
    let c = data ? rowToChart(data) : null;
    if (!c) { const t = trades.find((x) => x.dbId === dbId); if (t) c = await chartFromCandles(getSupabase(), t); }
    chartCache.current.set(dbId, c);
    return c;
  }

  async function deleteTrade(t: Trade) {
    if (!t.dbId) return;
    if (!window.confirm(`Delete ${t.symbol} ${t.side === "buy" ? "long" : "short"} of ${shortStamp(t.openTime)}? Its journal entry and chart go too. This cannot be undone.`)) return;
    const { error } = await getSupabase().from("trades").delete().eq("id", t.dbId);
    if (error) return setError(error.message);
    dropTrade(t.dbId);
  }

  const pick = (v: View) => { setView(v); remember("edgelog.view", v); };

  return (
    <div className="page">
      <PageHead title="Trades" sub="Every closed trade. Hover a row to see its chart, click Review to journal it." />
      {tradesLoading ? <div className="card muted">Loading your trades…</div> : (
        <TradesTable
          trades={shown}
          journal={journal}
          chartIds={chartIds}
          onDelete={deleteTrade}
          loadChart={loadChart}
          setupNames={setupNames}
          toolbar={
            <div className="views">
              <div className="chips" role="group" aria-label="Saved views">
                {VIEWS.filter((v) => journal || !["todo", "mistakes", "clean"].includes(v.id)).map((v) => (
                  <button key={v.id} type="button" className={"chip view" + (view === v.id ? " on" : "")} aria-pressed={view === v.id} onClick={() => pick(v.id)}>
                    {v.label} <span className="view-n">{counts[v.id]}</span>
                  </button>
                ))}
              </div>
              {setups.length > 0 && journal && (
                <select value={setup} onChange={(e) => setSetup(e.target.value)} aria-label="Setup">
                  <option value="">Any setup</option>
                  {setups.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
            </div>
          }
        />
      )}
    </div>
  );
}
