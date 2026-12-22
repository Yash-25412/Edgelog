"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import { useApp, type Account } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { SyncPanel } from "@/components/SyncPanel";
import { saveCandleDays } from "@/lib/candlestore";
import { looksLikeM1, parseMt5Bars, symbolFromFilename } from "@/lib/import/bars";
import { alignment, chartWindow } from "@/lib/engine/chartwindow";
import { chartToRow } from "@/lib/charts";
import { tradeToRow } from "@/lib/db";
import { buildManualTrade } from "@/lib/manual";
import { money } from "@/lib/format";

/* eslint-disable @typescript-eslint/no-explicit-any */

interface ImportResult { found: number; added: number; skipped: number; warnings: string[] }

const SECTIONS = [
  { id: "sync", label: "Connect MT5" },
  { id: "import", label: "Import a report" },
  { id: "candles", label: "Price candles" },
  { id: "manual", label: "Log a trade" },
  { id: "limits", label: "Prop firm limits" },
];

function ImportReport() {
  const { accounts, selected, reloadAccounts, reloadTrades, selectAccount, setError } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<string>(selected !== "all" ? selected : accounts.length === 1 ? accounts[0].id : "new");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function doImport(e: React.FormEvent) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return setErr("Choose the .xlsx report first.");
    setBusy(true); setErr(null); setResult(null); setError(null);
    try {
      const sb = getSupabase();
      const { data: s } = await sb.auth.getSession();
      if (!s.session) throw new Error("Your session has expired. Sign in again.");
      const fd = new FormData();
      fd.append("file", file);
      fd.append("accountId", target);
      fd.append("accountName", newName);
      const res = await fetch("/api/import", { method: "POST", headers: { Authorization: `Bearer ${s.session.access_token}` }, body: fd });
      const json = await res.json().catch(() => ({ error: "The server sent an unexpected reply." }));
      if (!res.ok) throw new Error(json.error ?? "Import failed.");
      setResult(json as ImportResult);
      await reloadAccounts();
      setTarget(json.accountId);
      selectAccount(json.accountId);
      reloadTrades();
      if (fileRef.current) fileRef.current.value = "";
      setNewName("");
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card import" id="import" onSubmit={doImport}>
      <h2>Import an MT5 report</h2>
      <p className="muted small">
        In MetaTrader 5 open the <b>Toolbox, History</b> tab, right-click, choose <b>Report, Open XML (MS Excel 2007)</b>, or save the broker&apos;s
        <b> ReportHistory….xlsx</b>. Importing the same report twice is safe: trades already saved are skipped.
      </p>
      <div className="row">
        <label>Import into
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="new">A new account</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {target === "new" && <label>Account name (optional)<input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. FundedNext 6K Eva" /></label>}
        <label>MT5 report (.xlsx)<input ref={fileRef} type="file" accept=".xlsx" /></label>
      </div>
      <button className="primary" disabled={busy}>{busy ? "Importing…" : "Import"}</button>
      {err && <div className="notice bad">{err}</div>}
      {result && (
        <div className="notice">
          Found {result.found} trades: {result.added} added, {result.skipped} already saved.
          {result.warnings.length > 0 && <ul>{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </div>
      )}
    </form>
  );
}

function Candles() {
  const { trades, userId, refreshCharts } = useApp();
  const ref = useRef<HTMLInputElement>(null);
  const [symbol, setSymbol] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<{ symbol: string; saved: number; notCovered: number; mismatch: number; skippedRows: number; days?: number; bars?: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<{ symbol: string; days: number; from: string; to: string }[] | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      const by = new Map<string, { days: number; from: string; to: string }>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from("candles").select("symbol, day").order("day", { ascending: true }).range(from, from + 999);
        if (error) return setCoverage(null);
        for (const r of data ?? []) {
          const d = String(r.day).slice(0, 10);
          const x = by.get(r.symbol) ?? { days: 0, from: d, to: d };
          x.days++; x.to = d > x.to ? d : x.to; x.from = d < x.from ? d : x.from;
          by.set(r.symbol, x);
        }
        if (!data || data.length < 1000) break;
      }
      setCoverage([...by].map(([s, x]) => ({ symbol: s, ...x })).sort((a, b) => a.symbol.localeCompare(b.symbol)));
    })();
  }, [tick]);

  async function doCandles(e: React.FormEvent) {
    e.preventDefault();
    const file = ref.current?.files?.[0];
    const sym = symbol.trim();
    if (!file) return setErr("Choose the bars file first.");
    if (!sym) return setErr("Type the symbol exactly as it appears in your trades, for example XAUUSD.");
    setBusy(true); setErr(null); setResult(null);
    try {
      const meta = symbolFromFilename(file.name);
      if (meta && meta.timeframe !== "M1") throw new Error(`This file has ${meta.timeframe} bars. Export 1 Minute (M1) bars instead.`);
      const { bars, skipped } = parseMt5Bars(await file.text());
      if (!bars.length) throw new Error("No candles could be read from that file.");
      if (!looksLikeM1(bars)) throw new Error("These do not look like 1-minute bars. In MT5, set the timeframe to 1 Minute before exporting.");
      const sb = getSupabase();
      const mine = trades.filter((t) => t.dbId && t.symbol.toLowerCase() === sym.toLowerCase());
      setProgress("Saving candles for the live chart…");
      const saved = await saveCandleDays(sb, userId, sym.toUpperCase(), bars, (d, n) => setProgress(`Saving candles for the live chart… ${d} of ${n} days`));
      setProgress(null);
      let notCovered = 0, mismatch = 0;
      const rows: ReturnType<typeof chartToRow>[] = [];
      for (const t of mine) {
        const w = chartWindow(t, bars);
        if (!w) { notCovered++; continue; }
        const a = alignment(t, bars);
        if (!a.entryFits || !a.exitFits) { mismatch++; continue; }
        rows.push(chartToRow(w, t.dbId!, userId));
      }
      for (let i = 0; i < rows.length; i += 20) {
        const { error } = await sb.from("trade_charts").upsert(rows.slice(i, i + 20), { onConflict: "trade_id" });
        if (error) throw new Error(/trade_charts/.test(error.message) ? "The charts table does not exist yet. Run 0003_charts.sql in Supabase first." : error.message);
      }
      setResult({ symbol: sym, saved: rows.length, notCovered, mismatch, skippedRows: skipped, days: saved.days, bars: saved.bars });
      refreshCharts();
      setTick((n) => n + 1);
      if (ref.current) ref.current.value = "";
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Could not build the charts.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <form className="card import" id="candles" onSubmit={doCandles}>
      <h2>Price candles</h2>
      <p className="muted small">
        Candles give every trade a chart and feed the Live chart. MT5 sync sends them by itself. To add older history: in MetaTrader 5 press <b>Ctrl+U</b>, open the <b>Bars</b> tab,
        pick the symbol and <b>1 Minute</b>, set the dates, click <b>Request</b>, then <b>Export Bars</b>. The file is read in your browser.
      </p>
      {coverage && coverage.length > 0 && (
        <div className="coverage">
          {coverage.map((c) => (
            <div key={c.symbol} className="cov"><b>{c.symbol}</b><span className="muted small">{c.days} days saved, {c.from} to {c.to}</span></div>
          ))}
        </div>
      )}
      <div className="row">
        <label>Bars file (.csv)
          <input ref={ref} type="file" accept=".csv,.txt" onChange={(e) => { const f = e.target.files?.[0]; const m = f ? symbolFromFilename(f.name) : null; if (m) setSymbol(m.symbol); }} />
        </label>
        <label>Symbol in your trades<input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="e.g. XAUUSD" /></label>
      </div>
      <button className="primary" disabled={busy}>{busy ? progress ?? "Building charts…" : "Save candles and build charts"}</button>
      {err && <div className="notice bad">{err}</div>}
      {result && (
        <div className="notice">
          {result.symbol}: {result.bars?.toLocaleString()} candles ({result.days} days) saved for the live chart, and {result.saved} trade charts built.
          {result.notCovered > 0 && ` ${result.notCovered} trades fall outside the dates in your file.`}
          {result.mismatch > 0 && ` ${result.mismatch} trades were skipped because their prices do not fit these candles (a different price feed or clock).`}
          {result.skippedRows > 0 && ` ${result.skippedRows} unreadable rows in the file were ignored.`}
        </div>
      )}
    </form>
  );
}

function Manual() {
  const { accounts, userId, reloadAccounts, reloadTrades, selectAccount } = useApp();
  const [mf, setMf] = useState<Record<string, string>>({ account: accounts.find((a) => a.platform === "manual")?.id ?? "new", accName: "", side: "buy", reason: "manual" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const setF = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setMf((o) => ({ ...o, [k]: e.target.value }));

  async function doManual(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const numOrNull = (v?: string) => (v && v.trim() !== "" ? Number(v) : null);
      const sb = getSupabase();
      const trade = buildManualTrade({
        symbol: mf.symbol ?? "", side: mf.side === "sell" ? "sell" : "buy", volume: Number(mf.volume),
        openTime: mf.openTime ?? "", openPrice: Number(mf.openPrice), closeTime: mf.closeTime ?? "", closePrice: Number(mf.closePrice),
        profit: Number(mf.profit), commission: numOrNull(mf.commission) ?? 0, swap: numOrNull(mf.swap) ?? 0,
        sl: numOrNull(mf.sl), tp: numOrNull(mf.tp), exitReason: (mf.reason as any) || null,
      }, `manual-${crypto.randomUUID()}`);
      let accountId = mf.account;
      if (accountId === "new") {
        const { data, error } = await sb.from("accounts").insert({ user_id: userId, name: mf.accName?.trim() || "Manual trades", platform: "manual" }).select("id").single();
        if (error) throw new Error(error.message);
        accountId = data.id;
      }
      const { error } = await sb.from("trades").insert(tradeToRow(trade, userId, accountId));
      if (error) throw new Error(error.message);
      await reloadAccounts();
      selectAccount(accountId);
      reloadTrades();
      setMf((o) => ({ ...o, account: accountId, symbol: "", volume: "", openPrice: "", closePrice: "", profit: "", commission: "", swap: "", sl: "", tp: "" }));
      setMsg({ ok: true, text: `Saved ${trade.symbol} ${trade.side === "buy" ? "long" : "short"} (${money(trade.net, true)}).` });
    } catch (x) {
      setMsg({ ok: false, text: x instanceof Error ? x.message : "Could not save the trade." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card import" id="manual" onSubmit={doManual}>
      <h2>Log a trade by hand</h2>
      <p className="muted small">For trades that are not in an MT5 report. Use the same clock as your platform for the times. Profit is the gross result in money (negative for a loss), before commission and swap.</p>
      <div className="row">
        <label>Account
          <select value={mf.account} onChange={setF("account")}>
            <option value="new">A new manual account</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {mf.account === "new" && <label>Account name (optional)<input value={mf.accName ?? ""} onChange={setF("accName")} placeholder="e.g. Personal manual" /></label>}
        <label>Symbol<input required value={mf.symbol ?? ""} onChange={setF("symbol")} placeholder="XAUUSD" /></label>
        <label>Side<select value={mf.side} onChange={setF("side")}><option value="buy">Buy / Long</option><option value="sell">Sell / Short</option></select></label>
        <label>Volume (lots)<input required type="number" step="any" min="0" value={mf.volume ?? ""} onChange={setF("volume")} /></label>
      </div>
      <div className="row">
        <label>Entry time<input required type="datetime-local" value={mf.openTime ?? ""} onChange={setF("openTime")} /></label>
        <label>Entry price<input required type="number" step="any" value={mf.openPrice ?? ""} onChange={setF("openPrice")} /></label>
        <label>Exit time<input required type="datetime-local" value={mf.closeTime ?? ""} onChange={setF("closeTime")} /></label>
        <label>Exit price<input required type="number" step="any" value={mf.closePrice ?? ""} onChange={setF("closePrice")} /></label>
      </div>
      <div className="row">
        <label>Profit / loss (money)<input required type="number" step="any" value={mf.profit ?? ""} onChange={setF("profit")} /></label>
        <label>Commission (optional, negative)<input type="number" step="any" value={mf.commission ?? ""} onChange={setF("commission")} /></label>
        <label>Swap (optional)<input type="number" step="any" value={mf.swap ?? ""} onChange={setF("swap")} /></label>
        <label>Stop at entry (optional, gives R)<input type="number" step="any" value={mf.sl ?? ""} onChange={setF("sl")} /></label>
        <label>Target (optional)<input type="number" step="any" value={mf.tp ?? ""} onChange={setF("tp")} /></label>
        <label>How it ended<select value={mf.reason} onChange={setF("reason")}><option value="manual">Closed by me</option><option value="sl">Stop hit</option><option value="tp">Target hit</option></select></label>
      </div>
      <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save trade"}</button>
      {msg && <div className={msg.ok ? "notice" : "notice bad"}>{msg.text}{msg.ok && <> <Link href="/review">Review it now</Link></>}</div>}
    </form>
  );
}

function LimitsRow({ a }: { a: Account }) {
  const { reloadAccounts } = useApp();
  const v = (n: number | null) => (n === null ? "" : String(n));
  const [f, setF] = useState({ daily: v(a.dailyLossLimit), max: v(a.maxLossLimit), target: v(a.profitTarget) });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = f.daily !== v(a.dailyLossLimit) || f.max !== v(a.maxLossLimit) || f.target !== v(a.profitTarget);
  const toNum = (s: string) => (s.trim() === "" ? null : Math.abs(Number(s)));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { daily_loss_limit: toNum(f.daily), max_loss_limit: toNum(f.max), profit_target: toNum(f.target) };
    if (Object.values(row).some((x) => x !== null && !Number.isFinite(x))) return setMsg({ ok: false, text: "Use plain numbers, for example 300." });
    const { error } = await getSupabase().from("accounts").update(row).eq("id", a.id);
    if (error) return setMsg({ ok: false, text: /column/.test(error.message) ? "Run 0010_review.sql in Supabase first." : error.message });
    await reloadAccounts();
    setMsg({ ok: true, text: "Saved." });
  }
  return (
    <form className="limits-row" onSubmit={save}>
      <b>{a.name}</b>
      <label>Daily loss limit<input inputMode="decimal" value={f.daily} onChange={(e) => setF({ ...f, daily: e.target.value })} placeholder="e.g. 300" /></label>
      <label>Max loss limit<input inputMode="decimal" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} placeholder="e.g. 600" /></label>
      <label>Profit target<input inputMode="decimal" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} placeholder="e.g. 480" /></label>
      <button className="primary sm" disabled={!dirty}>Save</button>
      {msg && <span className={msg.ok ? "pos small" : "neg small"}>{msg.text}</span>}
    </form>
  );
}

function Limits() {
  const { accounts, has0010 } = useApp();
  return (
    <section className="card" id="limits">
      <h2>Prop firm limits</h2>
      <p className="muted small">In account money, as your firm states them. The dashboard tracks them from your closed trades: daily loss on your latest trading day, and max loss from the starting balance (static). Your firm&apos;s own dashboard is the one that counts.</p>
      {!has0010 ? (
        <div className="notice">Limits are not switched on yet. Run <b>0010_review.sql</b> in the Supabase SQL Editor, then reload.</div>
      ) : accounts.length === 0 ? (
        <p className="muted small">Add an account first by importing a report or connecting MT5.</p>
      ) : (
        <div className="limits-list">{accounts.map((a) => <LimitsRow key={a.id} a={a} />)}</div>
      )}
    </section>
  );
}

export default function DataPage() {
  useEffect(() => {
    const h = window.location.hash.replace("#", "");
    if (h) setTimeout(() => document.getElementById(h)?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  }, []);
  return (
    <div className="page">
      <PageHead title="Data and sync" sub="Where your trades and candles come from, and the limits EdgeLog tracks for you." />
      <nav className="jump" aria-label="On this page">
        {SECTIONS.map((s) => <a key={s.id} href={`#${s.id}`}>{s.label}</a>)}
        <Link href="/strategy">Strategy packs</Link>
      </nav>
      <SyncPanel />
      <ImportReport />
      <Candles />
      <Manual />
      <Limits />
    </div>
  );
}
