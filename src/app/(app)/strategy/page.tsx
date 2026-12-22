"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { useApp } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { BUCKET } from "@/lib/journal";
import { rowToSetup, type Setup } from "@/lib/setups";
import { groupBySortOrder, groupRules, matchesSearch, refsLabel } from "@/lib/engine/strategy";
import { exportPack, importPack, loadStrategyData, setRuleFigure, signedUrls, type Item, type Rule, type SetupFull, type Strategy, type StrategyData } from "@/lib/strategy";
import { SetupsManager } from "@/components/SetupsManager";
import { SetupPanel, blankSetup } from "@/components/SetupPanel";
import { ItemsEditor, Lightbox, LinesEditor, RuleRefs, type LightboxImage } from "@/components/StrategyParts";

type Tab = "overview" | "setups" | "rules" | "glossary";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "setups", label: "Setups" },
  { id: "rules", label: "Rules" },
  { id: "glossary", label: "Glossary" },
];

function remember(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* optional */ } }
function recall(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }

export default function StrategyPage() {
  const router = useRouter();
  const { reloadSetups } = useApp();
  const [userId, setUserId] = useState("");
  const [data, setData] = useState<StrategyData | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [legacy, setLegacy] = useState<Setup[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [openSetup, setOpenSetup] = useState<SetupFull | null>(null);
  const [box, setBox] = useState<{ images: LightboxImage[]; start: number } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [report, setReport] = useState<{ kind: "ok" | "bad"; text: string; notes?: string[] } | null>(null);
  const [flash, setFlash] = useState<number | null>(null);
  const packRef = useRef<HTMLInputElement>(null);

  // Picture links are signed for an hour. Reuse a link while it is fresh, so images do not reload
  // (and flicker) every time the page data is refreshed after an edit; re-sign only new or ageing ones.
  const signed = useRef(new Map<string, { url: string; at: number }>());
  const signFresh = useCallback(async (paths: string[]) => {
    const now = Date.now();
    const wanted = [...new Set(paths.filter(Boolean))];
    const stale = wanted.filter((p) => { const c = signed.current.get(p); return !c || now - c.at > 45 * 60_000; });
    if (stale.length) {
      const got = await signedUrls(getSupabase(), stale);
      for (const [p, url] of Object.entries(got)) signed.current.set(p, { url, at: now });
    }
    const out: Record<string, string> = {};
    for (const p of wanted) { const c = signed.current.get(p); if (c) out[p] = c.url; }
    setUrls((cur) => (JSON.stringify(cur) === JSON.stringify(out) ? cur : out));
  }, []);

  // reloadSetups tells the rest of the app (the review screen's setup picker) that setups changed.
  // Kept in a ref so this page's loader never depends on it.
  const reloadSetupsRef = useRef(reloadSetups);
  reloadSetupsRef.current = reloadSetups;

  const load = useCallback(async (openId?: string | null) => {
    const sb = getSupabase();
    const { data: s } = await sb.auth.getSession();
    if (!s.session) return router.replace("/login");
    setUserId(s.session.user.id);
    const res = await loadStrategyData(sb);
    if (res.missing === "0009_strategy.sql") {
      setMissing(res.missing);
      const { data: old } = await sb.from("setups").select("*").order("name");
      setLegacy((old ?? []).map(rowToSetup));
    } else if (res.missing) setMissing(res.missing);
    else if (res.error) setError(res.error);
    if (!res.data) return setData({ strategies: [], rules: [], setups: [], shots: [] });
    setMissing(null);
    setError(null);
    setData(res.data);
    reloadSetupsRef.current();
    await signFresh([...res.data.shots.map((x) => x.path), ...res.data.rules.map((r) => r.figurePath ?? "")]);
    setActiveId((cur) => {
      const ids = res.data!.strategies.map((x) => x.id);
      if (cur && ids.includes(cur)) return cur;
      const saved = recall("edgelog.strategy");
      return saved && ids.includes(saved) ? saved : ids[0] ?? null;
    });
    if (openId !== undefined) setOpenSetup(openId ? res.data.setups.find((x) => x.id === openId) ?? null : null);
  }, [router, signFresh]);

  // keep links valid when the page stays open for hours
  useEffect(() => {
    const t = setInterval(() => { signFresh([...signed.current.keys()]); }, 10 * 60_000);
    return () => clearInterval(t);
  }, [signFresh]);

  // first load, once
  useEffect(() => {
    const h = window.location.hash.replace("#", "") as Tab;
    if (TABS.some((t) => t.id === h)) setTab(h);
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ?setup=<id> opens that setup (links from a trade's journal)
  useEffect(() => {
    if (!data) return;
    const id = new URLSearchParams(window.location.search).get("setup");
    if (!id) return;
    const s = data.setups.find((x) => x.id === id);
    if (s) { setOpenSetup(s); if (s.strategyId) setActiveId(s.strategyId); setTab("setups"); }
    window.history.replaceState(null, "", "/strategy#setups");
  }, [data]);

  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, "", `#${t}`); };
  const st = data?.strategies.find((x) => x.id === activeId) ?? null;
  const rules = useMemo(() => (data && st ? data.rules.filter((r) => r.strategyId === st.id) : []), [data, st]);
  const setups = useMemo(() => (data && st ? data.setups.filter((s) => s.strategyId === st.id) : []), [data, st]);
  const outside = useMemo(() => (data ? data.setups.filter((s) => !st || s.strategyId !== st.id) : []), [data, st]);
  const shotsOf = useCallback((id: string) => (data?.shots ?? []).filter((x) => x.setupId === id).sort((a, b) => a.sortOrder - b.sortOrder), [data]);
  const categories = useMemo(() => [...new Set(["Level", "Trigger", "Confirmation", "Alignment", ...(data?.setups ?? []).map((s) => s.category)])], [data]);

  const openRule = (n: number) => {
    setOpenSetup(null);
    go("rules");
    setFlash(n);
    setTimeout(() => document.getElementById(`rule-${n}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
    setTimeout(() => setFlash(null), 2200);
  };

  async function doImport(file: File) {
    setReport(null);
    try {
      const r = await importPack(getSupabase(), userId, file, setProgress);
      setProgress(null);
      setActiveId(r.strategyId);
      remember("edgelog.strategy", r.strategyId);
      const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      setReport({ kind: "ok", text: `Imported: ${pl(r.rules, "rule", "rules")}, ${pl(r.setupsAdded, "new setup", "new setups")}, ${pl(r.setupsUpdated, "existing setup", "existing setups")} updated, ${pl(r.shots, "screenshot", "screenshots")}.`, notes: r.notes });
      await load();
    } catch (e: any) {
      setProgress(null);
      setReport({ kind: "bad", text: e?.message ?? String(e) });
    }
  }

  async function doExport() {
    if (!data || !st) return;
    setReport(null);
    try {
      const blob = await exportPack(getSupabase(), data, st.id, setProgress);
      setProgress(null);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${st.name.replace(/[^A-Za-z0-9 _.-]+/g, "").trim() || "strategy"}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e: any) {
      setProgress(null);
      setReport({ kind: "bad", text: e?.message ?? String(e) });
    }
  }

  async function newStrategy() {
    const name = window.prompt("Name of the new strategy", "My strategy");
    if (!name?.trim()) return;
    const { data: row, error: e } = await getSupabase().from("strategies").insert({ user_id: userId, name: name.trim(), sort_order: data?.strategies.length ?? 0 }).select("id").single();
    if (e) return setReport({ kind: "bad", text: /duplicate|unique/.test(e.message) ? `You already have a strategy called "${name.trim()}".` : e.message });
    setActiveId(row.id);
    remember("edgelog.strategy", row.id);
    go("overview");
    await load();
  }

  async function deleteStrategy() {
    if (!st) return;
    if (!window.confirm(`Delete the strategy "${st.name}" and its ${rules.length} rules? Its setups are kept (with their screenshots and trade tags) under "Setups not in this strategy".`)) return;
    const sb = getSupabase();
    const figs = rules.map((r) => r.figurePath).filter(Boolean) as string[];
    const { error: e } = await sb.from("strategies").delete().eq("id", st.id);
    if (e) return setReport({ kind: "bad", text: e.message });
    if (figs.length) await sb.storage.from(BUCKET).remove(figs);
    setActiveId(null);
    await load();
  }

  if (!data) return <div className="page"><div className="card muted">Loading your strategy…</div></div>;

  return (
    <div className="page strat">
      <PageHead title="Strategy" sub="Your rules, setups and their pictures in one place. The setups here are the ones you tick when you review a trade.">
        {data.strategies.length > 1 && (
          <select value={activeId ?? ""} onChange={(e) => { setActiveId(e.target.value); remember("edgelog.strategy", e.target.value); }} aria-label="Strategy">
            {data.strategies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </PageHead>

      {error && <div className="notice bad">{error}</div>}
      {missing && (
        <div className="notice">
          The Strategy area is not switched on yet. Run <b>{missing}</b> in the Supabase SQL Editor, then reload this page.
          {missing === "0009_strategy.sql" && " Until then your setups list still works below."}
        </div>
      )}
      {missing === "0009_strategy.sql" && userId && (
        <section className="card"><h2>My setups</h2><SetupsManager setups={legacy} userId={userId} onChange={() => load()} /></section>
      )}

      <input ref={packRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) doImport(f); }} />
      {progress && <div className="notice info">{progress}</div>}
      {report && (
        <div className={report.kind === "bad" ? "notice bad" : "notice"}>
          {report.text}
          {report.notes && report.notes.length > 0 && <ul>{report.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        </div>
      )}

      {!missing && !st && (
        <section className="card s-empty">
          <h2>Your strategy, in one place</h2>
          <p className="muted">Summary, rules, setups and their screenshots, side by side. Start from a strategy pack (a .zip exported from EdgeLog) or from a blank page.</p>
          <div className="row-btns">
            <button className="primary" onClick={() => packRef.current?.click()} disabled={!!progress}>Import a strategy pack</button>
            <button onClick={newStrategy}>Start a blank strategy</button>
          </div>
        </section>
      )}

      {st && (
        <>
          <StrategyHero
            st={st}
            compact={tab !== "overview"}
            counts={{ rules: rules.length, setups: setups.length, shots: setups.reduce((n, s) => n + shotsOf(s.id).length, 0) }}
            onSaved={() => load()}
            actions={
              <>
                <button onClick={() => packRef.current?.click()} disabled={!!progress}>Import pack</button>
                <button onClick={doExport} disabled={!!progress}>Export pack</button>
                <button onClick={newStrategy}>New strategy</button>
                <button className="danger" onClick={deleteStrategy}>Delete</button>
              </>
            }
          />

          <nav className="tabs s-tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} className={"tab" + (tab === t.id ? " on" : "")} onClick={() => go(t.id)}>
                {t.label}
                <span className="tab-n">{t.id === "setups" ? setups.length : t.id === "rules" ? rules.length : t.id === "glossary" ? st.glossary.length : ""}</span>
              </button>
            ))}
          </nav>

          {tab === "overview" && <Overview st={st} setups={setups} shotsOf={shotsOf} urls={urls} onOpenRule={openRule} onOpenSetup={(s) => setOpenSetup(s)} onSaved={() => load()} onGo={go} />}
          {tab === "setups" && (
            <SetupsGrid
              setups={setups}
              outside={outside}
              strategyName={st.name}
              shotsOf={shotsOf}
              urls={urls}
              onOpen={(s) => setOpenSetup(s)}
              onNew={() => setOpenSetup(blankSetup(st.id, setups[setups.length - 1]?.category ?? "Level", setups.length))}
              onAdopt={async (s) => { await getSupabase().from("setups").update({ strategy_id: st.id, sort_order: setups.length }).eq("id", s.id); load(); }}
            />
          )}
          {tab === "rules" && <RulesTab st={st} rules={rules} setups={setups} urls={urls} userId={userId} flash={flash} onOpenSetup={(s) => setOpenSetup(s)} onZoom={(images, start) => setBox({ images, start })} onChanged={() => load()} />}
          {tab === "glossary" && <GlossaryTab st={st} onOpenRule={openRule} onSaved={() => load()} />}
        </>
      )}

      {openSetup && (
        <SetupPanel
          setup={openSetup}
          shots={data.shots}
          rules={rules}
          urls={urls}
          userId={userId}
          categories={categories}
          allNames={data.setups.map((s) => ({ id: s.id, name: s.name }))}
          onClose={() => setOpenSetup(null)}
          onChanged={(id) => load(id)}
          onOpenRule={openRule}
        />
      )}
      {box && <Lightbox images={box.images} start={box.start} onClose={() => setBox(null)} />}
    </div>
  );
}

/* ---------- hero: name, summary, principles ---------- */

function StrategyHero({ st, counts, actions, onSaved, compact }: { st: Strategy; counts: { rules: number; setups: number; shots: number }; actions: React.ReactNode; onSaved: () => void; compact?: boolean }) {
  const [edit, setEdit] = useState(false);
  const [d, setD] = useState({ name: st.name, summary: st.summary, principles: st.principles });
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setD({ name: st.name, summary: st.summary, principles: st.principles }); setEdit(false); }, [st]);
  async function save() {
    if (!d.name.trim()) return setMsg("The strategy needs a name.");
    const { error } = await getSupabase().from("strategies").update({ name: d.name.trim(), summary: d.summary.trim() || null, principles: d.principles.map((p) => p.trim()).filter(Boolean), updated_at: new Date().toISOString() }).eq("id", st.id);
    if (error) return setMsg(/duplicate|unique/.test(error.message) ? "Another strategy already has that name." : error.message);
    setMsg(null);
    setEdit(false);
    onSaved();
  }
  return (
    <section className={"s-hero" + (compact && !edit ? " compact" : "")}>
      {edit ? (
        <div className="sheet-form">
          <label>Strategy name<input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
          <label>Summary<textarea rows={3} value={d.summary} onChange={(e) => setD({ ...d, summary: e.target.value })} placeholder="The strategy in two or three sentences." /></label>
          <LinesEditor label="Core principles" value={d.principles} onChange={(v) => setD({ ...d, principles: v })} placeholder="One idea per line" />
          {msg && <div className="notice bad">{msg}</div>}
          <div className="row-btns"><button className="primary" onClick={save}>Save</button><button onClick={() => { setEdit(false); setD({ name: st.name, summary: st.summary, principles: st.principles }); }}>Cancel</button></div>
        </div>
      ) : (
        <>
          <div className="s-hero-main">
            <span className="eyebrow">Strategy</span>
            <h1>{st.name}</h1>
            {!compact && (st.summary ? <p className="s-summary">{st.summary}</p> : <p className="muted">No summary yet. Use Edit to write the strategy in two or three sentences.</p>)}
            <div className="s-stats">
              <span><b>{counts.rules}</b> rules</span>
              <span><b>{counts.setups}</b> setups</span>
              <span><b>{counts.shots}</b> screenshots</span>
            </div>
          </div>
          {!compact && st.principles.length > 0 && (
            <ol className="s-principles">{st.principles.map((p, i) => <li key={i}>{p}</li>)}</ol>
          )}
          <div className="s-hero-actions"><button onClick={() => setEdit(true)}>Edit</button>{actions}</div>
        </>
      )}
    </section>
  );
}

/* ---------- overview: workflow, setups at a glance, open questions ---------- */

function Overview({ st, setups, shotsOf, urls, onOpenRule, onOpenSetup, onSaved, onGo }: {
  st: Strategy; setups: SetupFull[]; shotsOf: (id: string) => { path: string }[]; urls: Record<string, string>;
  onOpenRule: (n: number) => void; onOpenSetup: (s: SetupFull) => void; onSaved: () => void; onGo: (t: Tab) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [wf, setWf] = useState<Item[]>(st.workflow);
  const [oq, setOq] = useState<string[]>(st.openQuestions);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setWf(st.workflow); setOq(st.openQuestions); setEdit(false); }, [st]);
  async function save() {
    const { error } = await getSupabase().from("strategies").update({ workflow: wf.filter((x) => x.title.trim()), open_questions: oq.map((x) => x.trim()).filter(Boolean), updated_at: new Date().toISOString() }).eq("id", st.id);
    if (error) return setMsg(error.message);
    setEdit(false);
    onSaved();
  }
  const groups = groupBySortOrder(setups);
  return (
    <div className="s-over">
      <section className="card">
        <div className="card-head">
          <h2>How a trade is taken</h2>
          {!edit && <button className="link" onClick={() => setEdit(true)}>Edit workflow</button>}
        </div>
        {edit ? (
          <div className="sheet-form">
            <ItemsEditor value={wf} onChange={setWf} titleLabel="Step" bodyLabel="What you do" />
            <LinesEditor label="Open questions (rules not settled yet)" value={oq} onChange={setOq} />
            {msg && <div className="notice bad">{msg}</div>}
            <div className="row-btns"><button className="primary" onClick={save}>Save</button><button onClick={() => { setEdit(false); setWf(st.workflow); setOq(st.openQuestions); }}>Cancel</button></div>
          </div>
        ) : st.workflow.length ? (
          <ol className="flow">
            {st.workflow.map((w, i) => (
              <li key={i}>
                <span className="flow-n">{i + 1}</span>
                <div>
                  <b>{w.title}</b> <RuleRefs refs={w.refs} onOpen={onOpenRule} />
                  {w.body && <p className="muted">{w.body}</p>}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted small">No workflow yet. Write the routine from higher timeframe to order, one step at a time.</p>
        )}
      </section>

      <div className="s-side">
        {st.openQuestions.length > 0 && !edit && (
          <section className="card oq">
            <h2>Open questions</h2>
            <p className="muted small">Not settled yet. Decide these before trading them.</p>
            <ul>{st.openQuestions.map((q, i) => <li key={i}>{q}</li>)}</ul>
          </section>
        )}
        <section className="card">
          <div className="card-head"><h2>Setups at a glance</h2><button className="link" onClick={() => onGo("setups")}>All setups →</button></div>
          {groups.length === 0 && <p className="muted small">No setups yet.</p>}
          {groups.map((g) => (
            <div key={g.category} className="glance">
              <span className="sp-cat">{g.category}</span>
              <div className="glance-row">
                {g.items.map((s) => {
                  const cover = shotsOf(s.id)[0];
                  return (
                    <button type="button" key={s.id} className="glance-item" onClick={() => onOpenSetup(s)}>
                      {cover && urls[cover.path] ? <img src={urls[cover.path]} alt="" /> : <i />}
                      <span>{s.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

/* ---------- setups ---------- */

function SetupsGrid({ setups, outside, strategyName, shotsOf, urls, onOpen, onNew, onAdopt }: {
  setups: SetupFull[]; outside: SetupFull[]; strategyName: string; shotsOf: (id: string) => { path: string }[]; urls: Record<string, string>;
  onOpen: (s: SetupFull) => void; onNew: () => void; onAdopt: (s: SetupFull) => void;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const cats = [...new Set(groupBySortOrder(setups).map((g) => g.category))];
  const shown = setups.filter((s) => (!cat || s.category === cat) && matchesSearch(s, q));
  return (
    <div className="s-setups">
      <div className="s-toolbar">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search setups, checklists, entries…" aria-label="Search setups" />
        <div className="chips">
          <button type="button" className={"chip" + (!cat ? " on" : "")} onClick={() => setCat(null)}>All {setups.length}</button>
          {cats.map((c) => <button type="button" key={c} className={"chip" + (cat === c ? " on" : "")} onClick={() => setCat(cat === c ? null : c)}>{c} {setups.filter((s) => s.category === c).length}</button>)}
        </div>
        <button className="primary" onClick={onNew}>+ New setup</button>
      </div>
      {shown.length === 0 && <p className="muted">{setups.length ? "Nothing matches that search." : "No setups in this strategy yet."}</p>}
      {groupBySortOrder(shown).map((g) => (
        <section key={g.category} className="s-group">
          <h3 className="sp-cat">{g.category}</h3>
          <div className="s-grid">
            {g.items.map((s) => {
              const shots = shotsOf(s.id);
              const cover = shots[0];
              return (
                <button type="button" key={s.id} className="s-card" onClick={() => onOpen(s)}>
                  <div className="s-cover">
                    {cover && urls[cover.path] ? <img src={urls[cover.path]} alt="" loading="lazy" /> : <span className="muted small">No screenshot yet</span>}
                    {shots.length > 1 && <span className="s-count">{shots.length} pictures</span>}
                  </div>
                  <div className="s-meta">
                    <b>{s.name}</b>
                    {s.description && <p className="muted small">{s.description}</p>}
                    <div className="s-foot">
                      {s.conditions.length > 0 && <span>✓ {s.conditions.length} checks</span>}
                      {s.refs.length > 0 && <span>{refsLabel(s.refs)}</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {outside.length > 0 && (
        <section className="card s-outside">
          <h2>Setups not in this strategy</h2>
          <p className="muted small">From your older setups list or another strategy. Trades tagged with them keep their tags either way.</p>
          {outside.map((s) => (
            <div key={s.id} className="sm-row">
              <div className="sm-main"><b>{s.name}</b> <span className="muted small">· {s.category}</span>{s.description && <p className="muted small">{s.description}</p>}</div>
              <div className="sm-actions">
                <button type="button" className="link" onClick={() => onOpen(s)}>Open</button>
                {!s.strategyId && <button type="button" className="link" onClick={() => onAdopt(s)}>Add to {strategyName}</button>}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

/* ---------- rules ---------- */

function RulesTab({ st, rules, setups, urls, userId, flash, onOpenSetup, onZoom, onChanged }: {
  st: Strategy; rules: Rule[]; setups: SetupFull[]; urls: Record<string, string>; userId: string; flash: number | null;
  onOpenSetup: (s: SetupFull) => void; onZoom: (images: LightboxImage[], start: number) => void; onChanged: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const usedBy = (n: number) => setups.filter((s) => s.refs.includes(n));
  const figures: LightboxImage[] = rules.filter((r) => r.figurePath && urls[r.figurePath]).map((r) => ({ src: urls[r.figurePath!], name: `Rule ${r.number} · ${r.title}`, description: r.figureCaption ?? undefined }));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rules.filter((r) => words.every((w) => `${r.number} ${r.section} ${r.title} ${r.body} ${r.points.join(" ")}`.toLowerCase().includes(w)));
  const nextNumber = rules.reduce((m, r) => Math.max(m, r.number), 0) + 1;
  return (
    <div className="s-rules">
      <div className="s-toolbar">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rules…" aria-label="Search rules" />
        <nav className="sec-jump">
          {groupRules(rules).map((g) => <a key={g.section} href={`#sec-${g.rules[0].number}`} onClick={(e) => { e.preventDefault(); document.getElementById(`sec-${g.rules[0].number}`)?.scrollIntoView({ behavior: "smooth" }); }}>{g.section.replace(/^[A-Z]\.\s*/, "")}</a>)}
        </nav>
        <button className="primary" onClick={() => setAdding(true)}>+ Add rule</button>
      </div>
      {adding && (
        <RuleForm
          rule={{ id: "", strategyId: st.id, number: nextNumber, section: rules[rules.length - 1]?.section ?? "", title: "", body: "", points: [], figurePath: null, figureCaption: null }}
          userId={userId}
          taken={rules.map((r) => r.number)}
          onDone={(saved) => { setAdding(false); if (saved) onChanged(); }}
        />
      )}
      {rules.length === 0 && !adding && <p className="muted">No rules yet.</p>}
      {groupRules(shown).map((g) => (
        <section key={g.section} id={`sec-${g.rules[0].number}`} className="rule-sec">
          <h3 className="sp-cat">{g.section}</h3>
          {g.rules.map((r) =>
            editing === r.id ? (
              <RuleForm key={r.id} rule={r} userId={userId} taken={rules.filter((x) => x.id !== r.id).map((x) => x.number)} onDone={(saved) => { setEditing(null); if (saved) onChanged(); }} />
            ) : (
              <article key={r.id} id={`rule-${r.number}`} className={"rule" + (flash === r.number ? " flash" : "")}>
                <span className="rule-n">{r.number}</span>
                <div className="rule-text">
                  <h4>{r.title}</h4>
                  {r.body && <p>{r.body}</p>}
                  {r.points.length > 0 && <ul>{r.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
                  {usedBy(r.number).length > 0 && (
                    <div className="rule-used"><span className="muted small">Used by</span>{usedBy(r.number).map((s) => <button type="button" key={s.id} className="chip" onClick={() => onOpenSetup(s)}>{s.name}</button>)}</div>
                  )}
                  <button type="button" className="link rule-edit" onClick={() => setEditing(r.id)}>Edit</button>
                </div>
                {r.figurePath && urls[r.figurePath] && (
                  <button type="button" className="rule-fig" onClick={() => onZoom(figures, figures.findIndex((f) => f.src === urls[r.figurePath!]))} aria-label={`Enlarge picture for rule ${r.number}`}>
                    <img src={urls[r.figurePath]} alt={r.figureCaption ?? r.title} loading="lazy" />
                    {r.figureCaption && <span>{r.figureCaption}</span>}
                  </button>
                )}
              </article>
            ),
          )}
        </section>
      ))}
    </div>
  );
}

function RuleForm({ rule, userId, taken, onDone }: { rule: Rule; userId: string; taken: number[]; onDone: (saved: boolean) => void }) {
  const [d, setD] = useState(rule);
  const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!d.title.trim()) return setMsg("A rule needs a title.");
    if (!Number.isInteger(d.number) || d.number < 1) return setMsg("The rule number must be a whole number from 1.");
    if (taken.includes(d.number)) return setMsg(`Rule ${d.number} already exists. Pick another number.`);
    setBusy(true);
    const sb = getSupabase();
    const row = { number: d.number, section: d.section.trim(), title: d.title.trim(), body: d.body.trim(), points: d.points.map((p) => p.trim()).filter(Boolean), figure_caption: d.figureCaption?.trim() || null };
    const res = rule.id ? await sb.from("strategy_rules").update(row).eq("id", rule.id).select("*").single() : await sb.from("strategy_rules").insert({ ...row, user_id: userId, strategy_id: rule.strategyId }).select("*").single();
    if (res.error) { setBusy(false); return setMsg(res.error.message); }
    if (file) {
      const err = await setRuleFigure(sb, userId, { ...rule, id: res.data.id, number: d.number }, file);
      if (err) { setBusy(false); return setMsg(`Saved, but the picture failed: ${err}`); }
    }
    setBusy(false);
    onDone(true);
  }
  async function removeFigure() {
    if (!rule.figurePath || !window.confirm("Remove this rule's picture?")) return;
    const sb = getSupabase();
    await sb.from("strategy_rules").update({ figure_path: null }).eq("id", rule.id);
    await sb.storage.from(BUCKET).remove([rule.figurePath]);
    onDone(true);
  }
  async function remove() {
    if (!window.confirm(`Delete rule ${rule.number} "${rule.title}"? Setups that list this rule number keep the number.`)) return;
    const sb = getSupabase();
    const { error } = await sb.from("strategy_rules").delete().eq("id", rule.id);
    if (error) return setMsg(error.message);
    if (rule.figurePath) await sb.storage.from(BUCKET).remove([rule.figurePath]);
    onDone(true);
  }
  return (
    <div className="card sheet-form rule-form">
      <div className="row3">
        <label>Number<input type="number" min={1} value={d.number} onChange={(e) => setD({ ...d, number: Number(e.target.value) })} /></label>
        <label>Section<input value={d.section} onChange={(e) => setD({ ...d, section: e.target.value })} placeholder="e.g. B. Levels and how to mark them" /></label>
        <label>Title<input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></label>
      </div>
      <label>Rule<textarea rows={4} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} /></label>
      <LinesEditor label="Points (optional)" value={d.points} onChange={(v) => setD({ ...d, points: v })} />
      <div className="row2">
        <label>Picture {rule.figurePath ? "(replace)" : "(optional)"}<input type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label>Picture caption<input value={d.figureCaption ?? ""} onChange={(e) => setD({ ...d, figureCaption: e.target.value })} /></label>
      </div>
      {msg && <div className="notice bad">{msg}</div>}
      <div className="row-btns">
        <button className="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : rule.id ? "Save rule" : "Add rule"}</button>
        <button onClick={() => onDone(false)}>Cancel</button>
        {rule.figurePath && <button className="link" onClick={removeFigure}>Remove picture</button>}
        {rule.id && <button className="danger" onClick={remove}>Delete rule</button>}
      </div>
    </div>
  );
}

/* ---------- glossary ---------- */

function GlossaryTab({ st, onOpenRule, onSaved }: { st: Strategy; onOpenRule: (n: number) => void; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [g, setG] = useState<Item[]>(st.glossary);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setG(st.glossary); setEdit(false); }, [st]);
  async function save() {
    const { error } = await getSupabase().from("strategies").update({ glossary: g.filter((x) => x.title.trim()), updated_at: new Date().toISOString() }).eq("id", st.id);
    if (error) return setMsg(error.message);
    setEdit(false);
    onSaved();
  }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = st.glossary.filter((x) => words.every((w) => `${x.title} ${x.body}`.toLowerCase().includes(w)));
  return (
    <section className="card">
      <div className="card-head">
        {!edit && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search terms…" aria-label="Search glossary" />}
        {!edit && <button className="link" onClick={() => setEdit(true)}>Edit glossary</button>}
      </div>
      {edit ? (
        <div className="sheet-form">
          <ItemsEditor value={g} onChange={setG} titleLabel="Term" bodyLabel="Meaning in this strategy" />
          {msg && <div className="notice bad">{msg}</div>}
          <div className="row-btns"><button className="primary" onClick={save}>Save</button><button onClick={() => { setEdit(false); setG(st.glossary); }}>Cancel</button></div>
        </div>
      ) : st.glossary.length ? (
        <dl className="gloss">
          {shown.map((x, i) => (
            <div key={i}>
              <dt>{x.title}</dt>
              <dd>{x.body} <RuleRefs refs={x.refs} onOpen={onOpenRule} /></dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted small">No terms yet.</p>
      )}
    </section>
  );
}

