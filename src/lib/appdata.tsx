"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { rowToTrade } from "@/lib/db";
import { withFinalStopR } from "@/lib/engine/rfallback";
import { balanceBefore } from "@/lib/engine/stats";
import { isReviewed, rowToJournal, type Journal } from "@/lib/journal";
import { rowToSetup, type Setup } from "@/lib/setups";
import { coveredTradeIds } from "@/lib/candlewindow";
import { reviewQueue, reviewStreak, type Streak } from "@/lib/engine/review";
import type { Trade } from "@/lib/types";

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Account {
  id: string;
  name: string;
  platform: string;
  firm: string | null;
  starting_balance: number | null;
  dailyLossLimit: number | null;
  maxLossLimit: number | null;
  profitTarget: number | null;
}

export interface DayNote { day: string; plan: string | null; lesson: string | null }

export interface SyncInfo { accountId: string; lastSyncAt: string | null }

interface AppData {
  ready: boolean;
  email: string;
  userId: string;
  accounts: Account[];
  selected: string;
  selectAccount: (id: string) => void;
  account: Account | null;
  trades: Trade[];
  tradesLoading: boolean;
  error: string | null;
  setError: (e: string | null) => void;
  /** Null when 0002_journal.sql has not been run. */
  journal: Map<string, Journal> | null;
  /** The journal has finished its first load (until then the review queue is unknown). */
  journalReady: boolean;
  setups: Setup[];
  setupNames: Map<string, string>;
  setupsReady: boolean;
  /** False when 0010_review.sql has not been run (no review dates, checklist ticks, limits or day notes). */
  has0010: boolean;
  dayNotes: Map<string, DayNote>;
  saveDayNote: (day: string, patch: Partial<Pick<DayNote, "plan" | "lesson">>) => Promise<string | null>;
  start: number;
  queue: Trade[];
  streak: Streak;
  sync: SyncInfo[];
  chartIds: Set<string> | null;
  refreshCharts: () => void;
  reloadAccounts: () => Promise<Account[] | null>;
  reloadTrades: () => void;
  reloadJournal: () => void;
  reloadSetups: () => void;
  putJournal: (j: Journal) => void;
  dropTrade: (dbId: string) => void;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AppData | null>(null);

export function useApp(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppDataProvider");
  return v;
}

export function remember(key: string, value: string) {
  try { sessionStorage.setItem(key, value); } catch { /* storage can be unavailable; the app works without it */ }
}
export function recall(key: string): string | null {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

const num = (v: any) => (v === null || v === undefined || v === "" ? null : Number(v));

async function pageAll(make: (from: number, to: number) => any): Promise<{ rows: any[]; error: string | null }> {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999);
    if (error) return { rows, error: error.message };
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return { rows, error: null };
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [userId, setUserId] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState("all");
  const [trades, setTrades] = useState<Trade[]>([]);
  const [tradesLoading, setTradesLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [journal, setJournal] = useState<Map<string, Journal> | null>(new Map());
  const [journalReady, setJournalReady] = useState(false);
  const [setups, setSetups] = useState<Setup[]>([]);
  const [setupsReady, setSetupsReady] = useState(true);
  const [has0010, setHas0010] = useState(false);
  const [dayNotes, setDayNotes] = useState<Map<string, DayNote>>(new Map());
  const [sync, setSync] = useState<SyncInfo[]>([]);
  const [chartIds, setChartIds] = useState<Set<string> | null>(null);
  const [tradeTick, setTradeTick] = useState(0);
  const [journalTick, setJournalTick] = useState(0);
  const [setupTick, setSetupTick] = useState(0);
  const [chartTick, setChartTick] = useState(0);
  const tradesRef = useRef<Trade[]>([]);

  const reloadAccounts = useCallback(async () => {
    const sb = getSupabase();
    const { data, error } = await sb.from("accounts").select("*").order("created_at", { ascending: true });
    if (error) { setError(error.message); return null; }
    const list: Account[] = (data ?? []).map((a: any) => ({
      id: a.id, name: a.name, platform: a.platform, firm: a.firm ?? null,
      starting_balance: num(a.starting_balance),
      dailyLossLimit: num(a.daily_loss_limit), maxLossLimit: num(a.max_loss_limit), profitTarget: num(a.profit_target),
    }));
    // The curve starts at the balance before the earliest trade deal we hold (MT5's own balance history).
    // The saved starting_balance is only a fallback (manual accounts, or no balance history yet).
    await Promise.all(list.map(async (a) => {
      const { data: first } = await sb.from("ledger_rows").select("kind, balance, profit, commission, fee, swap")
        .eq("account_id", a.id).in("kind", ["entry", "exit"]).order("time", { ascending: true }).order("deal_id", { ascending: true }).limit(1);
      const f = first?.[0];
      if (f) a.starting_balance = balanceBefore({ kind: f.kind, balance: Number(f.balance), profit: Number(f.profit), commission: Number(f.commission), fee: Number(f.fee), swap: Number(f.swap) });
    }));
    setAccounts(list);
    return list;
  }, []);

  // session, accounts, feature checks
  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      const { data: s } = await sb.auth.getSession();
      if (!s.session) { router.replace("/login"); return; }
      setEmail(s.session.user.email ?? "");
      setUserId(s.session.user.id);
      const list = await reloadAccounts();
      const probe = await sb.from("day_notes").select("day").limit(1);
      setHas0010(!probe.error);
      if (list) {
        const saved = recall("edgelog.account");
        if (saved && (saved === "all" || list.some((a) => a.id === saved))) setSelected(saved);
        else if (list.length === 1) setSelected(list[0].id);
      }
      setReady(true);
    })();
  }, [router, reloadAccounts]);

  // trades for the chosen account
  useEffect(() => {
    if (!ready) return;
    let dead = false;
    (async () => {
      setTradesLoading(true);
      const sb = getSupabase();
      const { rows, error } = await pageAll((from, to) => {
        let q = sb.from("trades").select("*").order("close_time", { ascending: true }).order("external_id", { ascending: true }).range(from, to);
        if (selected !== "all") q = q.eq("account_id", selected);
        return q;
      });
      if (dead) return;
      if (error) setError(error);
      const list = withFinalStopR(rows.map(rowToTrade));
      tradesRef.current = list;
      setTrades(list);
      setTradesLoading(false);
    })();
    return () => { dead = true; };
  }, [ready, selected, tradeTick]);

  // journal
  useEffect(() => {
    if (!ready) return;
    let dead = false;
    (async () => {
      const { rows, error } = await pageAll((from, to) => getSupabase().from("trade_journal").select("*").range(from, to));
      if (dead) return;
      if (error) setJournal(null); // table not created yet
      else setJournal(new Map(rows.map((r) => [r.trade_id, rowToJournal(r)] as [string, Journal])));
      setJournalReady(true);
    })();
    return () => { dead = true; };
  }, [ready, journalTick]);

  // setups
  useEffect(() => {
    if (!ready) return;
    getSupabase().from("setups").select("*").order("name", { ascending: true }).then(({ data, error }) => {
      if (error) { setSetupsReady(false); setSetups([]); }
      else { setSetupsReady(true); setSetups((data ?? []).map(rowToSetup)); }
    });
  }, [ready, setupTick]);

  // day notes + sync status (both optional)
  useEffect(() => {
    if (!ready) return;
    const sb = getSupabase();
    if (has0010) {
      pageAll((from, to) => sb.from("day_notes").select("day, plan, lesson").range(from, to)).then(({ rows }) =>
        setDayNotes(new Map(rows.map((r) => [String(r.day).slice(0, 10), { day: String(r.day).slice(0, 10), plan: r.plan, lesson: r.lesson }] as [string, DayNote]))));
    }
    sb.from("sync_keys").select("account_id, last_sync_at, revoked_at").then(({ data, error }) => {
      if (!error) setSync((data ?? []).filter((k: any) => !k.revoked_at).map((k: any) => ({ accountId: k.account_id, lastSyncAt: k.last_sync_at })));
    });
  }, [ready, has0010]);

  // which trades have a chart (snapshot or candles); needed for previews only
  useEffect(() => {
    if (!ready || tradesLoading) return;
    let dead = false;
    (async () => {
      const sb = getSupabase();
      const ids = new Set<string>();
      const { rows } = await pageAll((from, to) => sb.from("trade_charts").select("trade_id").range(from, to));
      rows.forEach((r) => ids.add(r.trade_id));
      for (const x of await coveredTradeIds(sb, tradesRef.current)) ids.add(x);
      if (!dead) setChartIds(ids);
    })();
    return () => { dead = true; };
  }, [ready, tradesLoading, chartTick]);

  const selectAccount = useCallback((id: string) => { setSelected(id); remember("edgelog.account", id); }, []);
  // Stable functions: pages may list them as effect dependencies, so they must not change between renders
  // (a new function each render made the Strategy page reload in a loop).
  const refreshCharts = useCallback(() => setChartTick((n) => n + 1), []);
  const reloadTrades = useCallback(() => setTradeTick((n) => n + 1), []);
  const reloadJournal = useCallback(() => setJournalTick((n) => n + 1), []);
  const reloadSetups = useCallback(() => setSetupTick((n) => n + 1), []);

  const saveDayNote = useCallback(async (day: string, patch: Partial<Pick<DayNote, "plan" | "lesson">>) => {
    const cur = dayNotes.get(day) ?? { day, plan: null, lesson: null };
    const next = { ...cur, ...patch };
    const { error } = await getSupabase().from("day_notes").upsert(
      { user_id: userId, day, plan: next.plan?.trim() || null, lesson: next.lesson?.trim() || null, updated_at: new Date().toISOString() },
      { onConflict: "user_id,day" },
    );
    if (error) return /day_notes/.test(error.message) ? "Day notes are not switched on yet. Run 0010_review.sql in Supabase." : error.message;
    setDayNotes((m) => new Map(m).set(day, next));
    return null;
  }, [dayNotes, userId]);

  const putJournal = useCallback((j: Journal) => setJournal((m) => (m ? new Map(m).set(j.tradeId, j) : m)), []);
  const dropTrade = useCallback((dbId: string) => setTrades((all) => { const next = all.filter((t) => t.dbId !== dbId); tradesRef.current = next; return next; }), []);
  const signOut = useCallback(async () => { await getSupabase().auth.signOut(); router.replace("/login"); }, [router]);

  const start = useMemo(() => {
    const pick = selected === "all" ? accounts : accounts.filter((a) => a.id === selected);
    return pick.reduce((s, a) => s + (a.starting_balance ?? 0), 0);
  }, [accounts, selected]);

  const isDone = useCallback((t: Trade) => isReviewed(t.dbId && journal ? journal.get(t.dbId) : undefined), [journal]);
  const queue = useMemo(() => (journal && journalReady ? reviewQueue(trades, isDone) : []), [trades, journal, journalReady, isDone]);
  const streak = useMemo(() => reviewStreak(journal && journalReady ? trades : [], isDone), [trades, journal, journalReady, isDone]);
  const setupNames = useMemo(() => new Map(setups.map((s) => [s.id, s.name] as [string, string])), [setups]);

  const value: AppData = {
    ready, email, userId, accounts, selected, selectAccount,
    account: accounts.find((a) => a.id === selected) ?? null,
    trades, tradesLoading, error, setError, journal, journalReady, setups, setupNames, setupsReady, has0010, dayNotes, saveDayNote,
    start, queue, streak, sync, chartIds,
    refreshCharts,
    reloadAccounts,
    reloadTrades,
    reloadJournal,
    reloadSetups,
    putJournal, dropTrade, signOut,
  };

  if (!ready) return <main className="center muted">Loading…</main>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
