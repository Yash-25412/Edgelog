"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Key { id: string; account_id: string; key_hint: string; created_at: string; revoked_at: string | null; last_sync_at: string | null; last_login: string | null; last_server: string | null; last_result: any; sync_from?: string | null; sync_to?: string | null }

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

export default function ConnectPage() {
  const router = useRouter();
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const [account, setAccount] = useState("");
  const [keys, setKeys] = useState<Key[]>([]);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");

  const load = useCallback(async () => {
    const sb = getSupabase();
    const { data: s } = await sb.auth.getSession();
    if (!s.session) return router.replace("/login");
    const { data: accs } = await sb.from("accounts").select("id, name, platform").order("created_at", { ascending: true });
    setAccounts(accs ?? []);
    setAccount((cur) => cur || (accs ?? []).find((a: any) => a.platform === "mt5")?.id || (accs ?? [])[0]?.id || "new");
    const { data, error: e } = await sb.from("sync_keys").select("*").order("created_at", { ascending: false });
    if (e) setNotReady(true);
    else { setNotReady(false); setKeys(data ?? []); }
  }, [router]);

  useEffect(() => { setOrigin(window.location.origin); load(); }, [load]);
  useEffect(() => { const t = setInterval(load, 30_000); return () => clearInterval(t); }, [load]);

  const syncUrl = `${origin}/api/mt5/sync`;
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1600); } catch { /* select manually */ } };

  async function makeKey() {
    setBusy(true); setError(null); setNewKey(null);
    try {
      const sb = getSupabase();
      let acc = account;
      if (acc === "new") {
        const { data: s } = await sb.auth.getSession();
        const { data, error: e } = await sb.from("accounts").insert({ user_id: s.session!.user.id, name: "MT5 (auto-sync)", platform: "mt5" }).select("id").single();
        if (e) throw new Error(e.message);
        acc = data.id;
        setAccount(acc);
      }
      const { data, error: e } = await sb.rpc("edgelog_create_sync_key", { p_account: acc });
      if (e) throw new Error(/function/i.test(e.message) ? "Run 0005_mt5_sync.sql in Supabase first." : e.message);
      setNewKey(data as string);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not make a key."); }
    setBusy(false);
  }

  async function revoke(k: Key) {
    if (!window.confirm(`Stop syncing with key …${k.key_hint}? The EA using it will be refused from now on. Trades already synced stay.`)) return;
    const { error: e } = await getSupabase().from("sync_keys").update({ revoked_at: new Date().toISOString() }).eq("id", k.id);
    if (e) setError(e.message); else load();
  }

  const [range, setRange] = useState<Record<string, { from: string; to: string }>>({});
  const rangeOf = (k: Key) => range[k.id] ?? { from: k.sync_from ?? "", to: k.sync_to ?? "" };
  const setR = (k: Key, p: Partial<{ from: string; to: string }>) => setRange((o) => ({ ...o, [k.id]: { ...rangeOf(k), ...p } }));
  const [info, setInfo] = useState<string | null>(null);

  async function saveRange(k: Key) {
    setError(null); setInfo(null);
    const r = rangeOf(k);
    if (r.from && r.to && r.to < r.from) return setError("The end date is before the start date.");
    const { error: e } = await getSupabase().from("sync_keys").update({ sync_from: r.from || null, sync_to: r.to || null }).eq("id", k.id);
    if (e) return setError(/sync_from|column/i.test(e.message) ? "Run 0007_sync_dates.sql in Supabase first, then try again." : e.message);
    setInfo(`From now on this key only brings in trades ${r.from ? "from " + r.from : "from the start"} ${r.to ? "to " + r.to : "onwards"}.`);
    load();
  }

  async function removeOutside(k: Key) {
    const r = rangeOf(k);
    if (!r.from && !r.to) return setError("Set a start or end date first.");
    const name = accName(k.account_id);
    if (!window.confirm(`Delete every trade in "${name}" that is outside ${r.from || "the start"} – ${r.to || "today"}? This includes trades imported from Excel, and their journal entries. Candles stay. This cannot be undone.`)) return;
    setError(null); setInfo(null);
    const sb = getSupabase();
    let n = 0;
    if (r.from) {
      const a = await sb.from("trades").delete().eq("account_id", k.account_id).lt("open_time", r.from).select("id");
      if (a.error) return setError(a.error.message);
      n += a.data?.length ?? 0;
      await sb.from("ledger_rows").delete().eq("account_id", k.account_id).lt("time", r.from);
    }
    if (r.to) {
      const next = new Date(Date.parse(r.to + "T00:00:00Z") + 86400_000).toISOString().slice(0, 10);
      const b = await sb.from("trades").delete().eq("account_id", k.account_id).gte("close_time", next).select("id");
      if (b.error) return setError(b.error.message);
      n += b.data?.length ?? 0;
      await sb.from("ledger_rows").delete().eq("account_id", k.account_id).gte("time", next);
    }
    setInfo(`Removed ${n} trade${n === 1 ? "" : "s"} outside the range from "${name}".`);
  }

  const accName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "Deleted account";
  const live = keys.filter((k) => !k.revoked_at);

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">Edge<span>Log</span></div>
        <div className="top-right"><Link href="/dashboard" className="linkbtn">← Dashboard</Link></div>
      </header>

      <section className="card">
        <h2>Connect MetaTrader 5</h2>
        <p className="muted small">
          A small add-on (an &quot;expert advisor&quot;) runs inside your own MT5 and sends your closed trades and this chart&apos;s 1-minute candles to EdgeLog every few minutes.
          It only reads: it never places, changes or closes an order. Your MT5 password never leaves your computer. MT5 must be open for it to sync (a VPS works too).
        </p>
        {notReady && <div className="notice bad">Sync is not switched on yet. Run <b>0005_mt5_sync.sql</b> in the Supabase SQL Editor, then reload this page.</div>}
        {error && <div className="notice bad">{error}</div>}

        <ol className="steps">
          <li>
            <b>Make a sync key</b> for the EdgeLog account these trades belong to.
            <div className="row" style={{ alignItems: "end", marginTop: 8 }}>
              <label>Account
                <select value={account} onChange={(e) => setAccount(e.target.value)}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  <option value="new">A new account</option>
                </select>
              </label>
              <button className="primary" disabled={busy || notReady} onClick={makeKey}>{busy ? "Making…" : "Make sync key"}</button>
            </div>
            {newKey && (
              <div className="keybox">
                <div className="muted small">Your key. Copy it now: it is shown only once.</div>
                <code>{newKey}</code>
                <button onClick={() => copy(newKey, "key")}>{copied === "key" ? "Copied ✓" : "Copy key"}</button>
              </div>
            )}
          </li>
          <li>
            <b>Download the add-on</b>: <a href="/EdgeLogSync.mq5" download>EdgeLogSync.mq5</a>. In MT5 choose <b>File › Open Data Folder</b>, open <b>MQL5 › Experts</b>, and put the file there.
            Then in MT5&apos;s <b>Navigator</b> panel right-click <b>Expert Advisors › Refresh</b>. (If it shows a red icon, double-click it to open MetaEditor and press <b>Compile</b>.)
          </li>
          <li>
            <b>Allow EdgeLog&apos;s address</b>: MT5 <b>Tools › Options › Expert Advisors</b>, tick <b>Allow WebRequest for listed URL</b>, click the add row and paste:
            <div className="keybox"><code>{origin || "…"}</code><button onClick={() => copy(origin, "origin")}>{copied === "origin" ? "Copied ✓" : "Copy"}</button></div>
          </li>
          <li>
            <b>Attach it</b>: open the chart of the symbol you trade (e.g. XAUUSD), drag <b>EdgeLogSync</b> onto it (it never trades, so <b>Allow Algo Trading</b> can stay off). In the <b>Inputs</b> tab paste the key into <b>InpKey</b> and this into <b>InpUrl</b>:
            <div className="keybox"><code>{syncUrl}</code><button onClick={() => copy(syncUrl, "url")}>{copied === "url" ? "Copied ✓" : "Copy"}</button></div>
            Click OK. One key works for one MT5 account: if you switch accounts in MT5, make a second key for the other account and paste it in. The chart&apos;s top-left corner shows &quot;EdgeLog Sync&quot; and the result of each sync. The first sync sends up to a year of trades and 30 days of candles.
          </li>
        </ol>
      </section>

      <section className="card">
        <h2>Linked terminals</h2>
        {info && <div className="notice">{info}</div>}
        {live.length === 0 ? <p className="muted small">No keys yet.</p> : (
          <div className="scroll">
            <table>
              <thead><tr><th>Account</th><th>Key</th><th>MT5 login</th><th>Last sync</th><th>Last result</th><th></th></tr></thead>
              <tbody>
                {live.map((k) => (
                  <Fragment key={k.id}>
                  <tr>
                    <td>{accName(k.account_id)}</td>
                    <td className="muted">…{k.key_hint}</td>
                    <td>{k.last_login ? `${k.last_login} · ${k.last_server ?? ""}` : <span className="muted">waiting for first sync</span>}</td>
                    <td><span className={"syncdot " + (k.last_sync_at && Date.now() - Date.parse(k.last_sync_at) < 20 * 60_000 ? "on" : "off")} />{ago(k.last_sync_at)}</td>
                    <td className="small muted">{k.last_result ? `${k.last_result.trades_added ?? 0} new trades, ${k.last_result.candle_days ?? 0} candle days, ${k.last_result.open_positions ?? 0} open` : "–"}</td>
                    <td><button className="link danger" onClick={() => revoke(k)}>Stop syncing</button></td>
                  </tr>
                  <tr className="range-row">
                    <td colSpan={6}>
                      <div className="row" style={{ alignItems: "end" }}>
                        <span className="small">Only bring in trades between</span>
                        <label>From<input type="date" value={rangeOf(k).from} onChange={(e) => setR(k, { from: e.target.value })} /></label>
                        <label>To (optional)<input type="date" value={rangeOf(k).to} onChange={(e) => setR(k, { to: e.target.value })} /></label>
                        <button onClick={() => saveRange(k)}>Save dates</button>
                        <button className="link danger" onClick={() => removeOutside(k)}>Remove trades already synced outside these dates</button>
                      </div>
                    </td>
                  </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">Dates are broker days. Empty = no limit. Green = synced in the last 20 minutes. Trades appear on the dashboard when they close. Open positions are not shown until they close.</p>
      </section>
    </div>
  );
}
