"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp } from "@/lib/appdata";

type Item = { id: string; label: string; href: string; d: string };

const ICON: Record<string, string> = {
  dashboard: "M3 13h7V3H3zM14 21h7V11h-7zM3 21h7v-4H3zM14 7h7V3h-7z",
  review: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9",
  trades: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  calendar: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4",
  analytics: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  strategy: "M4 4h11l5 5v11H4zM15 4v5h5M8 13h8M8 17h5",
  chart: "M7 3v18M7 7H4v8h3M17 5v14M17 9h-3v5h3M17 9h3v5h-3",
  data: "M4 7c0-2 16-2 16 0s-16 2-16 0zM4 7v10c0 2 16 2 16 0V7M4 12c0 2 16 2 16 0",
  more: "M5 12h.01M12 12h.01M19 12h.01",
};

const MAIN: Item[] = [
  { id: "dashboard", label: "Dashboard", href: "/dashboard", d: ICON.dashboard },
  { id: "review", label: "Review", href: "/review", d: ICON.review },
  { id: "trades", label: "Trades", href: "/trades", d: ICON.trades },
  { id: "calendar", label: "Calendar", href: "/calendar", d: ICON.calendar },
  { id: "analytics", label: "Analytics", href: "/analytics", d: ICON.analytics },
  { id: "strategy", label: "Strategy", href: "/strategy", d: ICON.strategy },
  { id: "chart", label: "Live chart", href: "/chart", d: ICON.chart },
];
const DATA: Item = { id: "data", label: "Data and sync", href: "/data", d: ICON.data };

const Icon = ({ d, size = 17 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);

export const BrandMark = () => (
  <svg width="20" height="24" viewBox="0 0 22 26" aria-hidden className="brand-mark">
    <line x1="6" y1="2" x2="6" y2="24" stroke="#2dd4a8" strokeWidth="1.8" />
    <rect x="2.5" y="7" width="7" height="11" rx="1.5" fill="#2dd4a8" />
    <line x1="16" y1="5" x2="16" y2="21" stroke="#ff6b6b" strokeWidth="1.8" />
    <rect x="12.5" y="9" width="7" height="8" rx="1.5" fill="none" stroke="#ff6b6b" strokeWidth="1.8" />
  </svg>
);

function ago(iso: string | null) {
  if (!iso) return null;
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

const DOW = ["S", "M", "T", "W", "T", "F", "S"];
const dowOf = (date: string) => DOW[new Date(date + "T00:00:00Z").getUTCDay()];

function activeId(path: string): string {
  if (path.startsWith("/trades/")) return "review";
  const hit = [...MAIN, DATA].find((i) => path === i.href || path.startsWith(i.href + "/"));
  return hit?.id ?? (path.startsWith("/connect") ? "data" : "dashboard");
}

function AccountSwitch() {
  const { accounts, selected, selectAccount, sync, account } = useApp();
  const keys = sync.filter((k) => selected === "all" || k.accountId === selected);
  const last = keys.map((k) => k.lastSyncAt).filter(Boolean).sort().at(-1) ?? null;
  const live = !!last && Date.now() - Date.parse(last) < 20 * 60_000;
  const sub = keys.length ? (last ? `Synced ${ago(last)}` : "Waiting for first sync") : account?.platform === "manual" ? "Logged by hand" : accounts.length ? "From MT5 reports" : "No account yet";
  return (
    <label className="acct">
      <span className={"acct-dot" + (live ? " live" : "")} aria-hidden />
      <span className="acct-text">
        <b>{selected === "all" ? (accounts.length > 1 ? "All accounts" : accounts[0]?.name ?? "No account") : account?.name ?? "Account"}</b>
        <small>{sub}</small>
      </span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M7 10l5 5 5-5" /></svg>
      <select value={selected} onChange={(e) => selectAccount(e.target.value)} aria-label="Account">
        <option value="all">All accounts</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  );
}

function StreakCard() {
  const { streak, queue, journal, journalReady, trades } = useApp();
  if (!journal || !journalReady || !trades.length) return null;
  const title = streak.days > 0 ? `${streak.days}-day review streak` : "Start a review streak";
  const sub = streak.pending
    ? `${queue.length} ${queue.length === 1 ? "trade" : "trades"} waiting`
    : queue.length
      ? `${queue.length} older ${queue.length === 1 ? "trade" : "trades"} waiting`
      : "Every trade reviewed";
  return (
    <Link href="/review" className={"streak" + (streak.days > 0 ? " on" : "")}>
      <span className="streak-top">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2c1 4 5 5.5 5 10.5A5 5 0 0 1 7 13c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-6 1-9.5z" /></svg>
        <span><b>{title}</b><small>{sub}</small></span>
      </span>
      <span className="streak-days" aria-label="Your last trading days">
        {streak.recent.map((d) => (
          <span key={d.date} title={`${d.date}: ${d.done} of ${d.trades} reviewed`}>
            <i className={d.done === d.trades ? "full" : d.done > 0 ? "part" : ""} />
            {dowOf(d.date)}
          </span>
        ))}
      </span>
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "/dashboard";
  const { queue, email, signOut, journal } = useApp();
  const [more, setMore] = useState(false);
  const on = activeId(path);
  useEffect(() => setMore(false), [path]);
  const initials = (email.split("@")[0].match(/[a-z]+/gi) ?? ["E"]).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "E";
  const badge = (id: string) => (id === "review" && journal && queue.length ? <span className="nav-badge">{queue.length > 99 ? "99+" : queue.length}</span> : null);

  return (
    <div className="app">
      <aside className="rail" aria-label="Main">
        <Link href="/dashboard" className="brand"><BrandMark /><span>Edge<em>Log</em></span></Link>
        <AccountSwitch />
        <nav className="nav">
          {MAIN.map((i) => (
            <Link key={i.id} href={i.href} className={"nav-item" + (on === i.id ? " on" : "")} aria-current={on === i.id ? "page" : undefined}>
              <Icon d={i.d} /><span>{i.label}</span>{badge(i.id)}
            </Link>
          ))}
        </nav>
        <StreakCard />
        <div className="rail-foot">
          <Link href={DATA.href} className={"nav-item" + (on === "data" ? " on" : "")} aria-current={on === "data" ? "page" : undefined}><Icon d={DATA.d} /><span>{DATA.label}</span></Link>
          <div className="me">
            <span className="avatar" aria-hidden>{initials}</span>
            <span className="me-mail" title={email}>{email}</span>
            <button type="button" className="link" onClick={signOut}>Sign out</button>
          </div>
        </div>
      </aside>

      <header className="mtop">
        <Link href="/dashboard" className="brand"><BrandMark /><span>Edge<em>Log</em></span></Link>
        <AccountSwitch />
      </header>

      <main className="main">{children}</main>

      <nav className="mtabs" aria-label="Main">
        {[MAIN[0], MAIN[1], MAIN[2], MAIN[3]].map((i) => (
          <Link key={i.id} href={i.href} className={on === i.id ? "on" : ""} aria-current={on === i.id ? "page" : undefined}>
            <Icon d={i.d} size={19} /><span>{i.id === "dashboard" ? "Home" : i.label}</span>{badge(i.id)}
          </Link>
        ))}
        <button type="button" className={["analytics", "strategy", "chart", "data"].includes(on) ? "on" : ""} onClick={() => setMore((v) => !v)} aria-expanded={more}>
          <Icon d={ICON.more} size={19} /><span>More</span>
        </button>
      </nav>
      {more && (
        <div className="msheet" role="dialog" aria-label="More pages" onClick={() => setMore(false)}>
          <div className="msheet-in" onClick={(e) => e.stopPropagation()}>
            {[MAIN[4], MAIN[5], MAIN[6], DATA].map((i) => (
              <Link key={i.id} href={i.href} className={"nav-item" + (on === i.id ? " on" : "")}><Icon d={i.d} /><span>{i.label}</span></Link>
            ))}
            <button type="button" className="nav-item" onClick={signOut}><Icon d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" /><span>Sign out</span></button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Page title row: title, a short line under it, and actions on the right. */
export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="phead">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {children && <div className="phead-act">{children}</div>}
    </div>
  );
}
