"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { useApp } from "@/lib/appdata";
import { rowToTrade } from "@/lib/db";
import { withFinalStopR } from "@/lib/engine/rfallback";
import { rowToChart } from "@/lib/charts";
import { TradeChart } from "@/components/TradeChart";
import { LiveChart } from "@/components/LiveChart";
import { Ring } from "@/components/Fx";
import { loadCandleBars, tradeCandleRange } from "@/lib/candlewindow";
import { seriesFromBars, type Series } from "@/lib/engine/series";
import type { ChartWindow } from "@/lib/engine/chartwindow";
import { planScore } from "@/lib/engine/review";
import { BUCKET, EMOTIONS, MISTAKES, rowToJournal, type Journal } from "@/lib/journal";
import type { Trade } from "@/lib/types";
import { SetupPicker } from "@/components/SetupPicker";
import { duration, money, num2, shortStamp } from "@/lib/format";

/* eslint-disable @typescript-eslint/no-explicit-any */

const cls = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "pos" : "neg");
const EXIT_NAME: Record<string, string> = { sl: "Stop loss", tp: "Take profit", stop_out: "Stop-out", manual: "Closed by hand" };
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

interface Form {
  setupIds: string[];
  tagsText: string;
  mistakes: string[];
  emotion: number | null;
  notes: string;
  screenshots: string[];
  checks: Record<string, number[]>;
}

const splitTags = (s: string) => [...new Set(s.split(",").map((x) => x.trim()).filter(Boolean))];

export interface QueueNav { pos: number; total: number; onNext: (saved?: boolean) => void; onPrev: (() => void) | null }

export function TradeReview({ id, queue }: { id: string; queue?: QueueNav }) {
  const router = useRouter();
  const { userId, setups, setupsReady, has0010, journal: allJournal, putJournal, dropTrade } = useApp();

  const [trade, setTrade] = useState<Trade | null>(null);
  const [form, setForm] = useState<Form>({ setupIds: [], tagsText: "", mistakes: [], emotion: null, notes: "", screenshots: [], checks: {} });
  const [reviewedAt, setReviewedAt] = useState<string | null>(null);
  const [journalMissing, setJournalMissing] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [newMistake, setNewMistake] = useState("");
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [m1, setM1] = useState<Series | null>(null);
  const [nearby, setNearby] = useState<Trade[]>([]);
  const [full, setFull] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [chart, setChart] = useState<ChartWindow | null>(null);
  const [savingChart, setSavingChart] = useState(false);

  useEffect(() => {
    if (!full) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [full]);

  useEffect(() => {
    let dead = false;
    (async () => {
      const sb = getSupabase();
      const { data: row, error } = await sb.from("trades").select("*").eq("id", id).maybeSingle();
      if (dead) return;
      if (error || !row) {
        setMessage({ kind: "bad", text: error?.message ?? "Trade not found." });
        setLoading(false);
        return;
      }
      const own = rowToTrade(row);
      // risk from the final stop needs the contract size, which is inferred from the account's trades in this symbol
      const { data: peers } = await sb.from("trades").select("*").eq("account_id", row.account_id).eq("symbol", row.symbol).limit(1000);
      const adj = withFinalStopR((peers ?? []).map(rowToTrade));
      if (dead) return;
      setTrade(adj.find((t) => t.externalId === own.externalId) ?? own);

      const { data: j, error: jErr } = await sb.from("trade_journal").select("*").eq("trade_id", id).maybeSingle();
      if (dead) return;
      if (jErr) setJournalMissing(true);
      else if (j) {
        const jr = rowToJournal(j);
        setForm({ setupIds: jr.setupIds, tagsText: jr.tags.join(", "), mistakes: jr.mistakes, emotion: jr.emotion, notes: jr.notes ?? "", screenshots: jr.screenshots, checks: jr.checks });
        setReviewedAt(jr.reviewedAt ?? null);
      }
      setLoading(false);

      // The chart: all saved candles around the trade, the same chart as the Live chart page.
      const range = tradeCandleRange(own);
      const bars = await loadCandleBars(sb, own.symbol, range.from, range.to);
      if (dead) return;
      if (bars.length && bars[0].time <= own.openTime && bars[bars.length - 1].time.slice(0, 16) >= own.closeTime.slice(0, 16)) {
        setM1(seriesFromBars(bars));
        setNearby(adj.filter((t) => t.closeTime >= range.from && t.openTime <= range.to + "T23:59:59"));
      } else {
        const { data: ch } = await sb.from("trade_charts").select("*").eq("trade_id", id).maybeSingle();
        if (!dead && ch) setChart(rowToChart(ch)); // older trades: the saved snapshot, if any
      }
    })();
    return () => { dead = true; };
  }, [id]);

  useEffect(() => {
    if (!form.screenshots.length) return setUrls({});
    getSupabase().storage.from(BUCKET).createSignedUrls(form.screenshots, 3600).then(({ data }) => {
      const m: Record<string, string> = {};
      (data ?? []).forEach((d: any) => { if (d.path && d.signedUrl) m[d.path] = d.signedUrl; });
      setUrls(m);
    });
  }, [form.screenshots]);

  const conditionsOf = useCallback((sid: string) => setups.find((s) => s.id === sid)?.conditions ?? [], [setups]);
  const score = planScore({ setupIds: form.setupIds, mistakes: form.mistakes, checks: form.checks }, conditionsOf);

  const knownMistakes = useMemo(() => {
    const used = new Set<string>();
    allJournal?.forEach((j) => j.mistakes.forEach((m) => used.add(m)));
    form.mistakes.forEach((m) => used.add(m));
    return [...MISTAKES, ...[...used].filter((m) => !MISTAKES.includes(m)).sort()];
  }, [allJournal, form.mistakes]);
  const tagSuggestions = useMemo(() => {
    const used = new Set<string>();
    allJournal?.forEach((j) => j.tags.forEach((t) => used.add(t)));
    return [...used].filter((t) => !splitTags(form.tagsText).includes(t)).slice(0, 12);
  }, [allJournal, form.tagsText]);

  const flash = (text: string) => { setToast(text); setTimeout(() => setToast((t) => (t === text ? null : t)), 2200); };

  const save = useCallback(async (override?: Partial<Form>, opts: { review?: boolean; quiet?: boolean } = {}) => {
    const f = { ...form, ...override };
    setSaving(true);
    setMessage(null);
    const stamp = opts.review ? reviewedAt ?? new Date().toISOString() : reviewedAt;
    const row: any = {
      trade_id: id,
      user_id: userId,
      ...(setupsReady ? { setup_ids: f.setupIds } : {}),
      tags: splitTags(f.tagsText),
      mistakes: f.mistakes,
      emotion: f.emotion,
      notes: f.notes.trim() || null,
      screenshots: f.screenshots,
      updated_at: new Date().toISOString(),
    };
    if (has0010) { row.checks = f.checks; row.reviewed_at = stamp; }
    const { error } = await getSupabase().from("trade_journal").upsert(row, { onConflict: "trade_id" });
    setSaving(false);
    if (error) {
      setMessage({ kind: "bad", text: `Could not save: ${error.message}` });
      return false;
    }
    if (has0010) setReviewedAt(stamp ?? null);
    const local: Journal = {
      tradeId: id, setup: null, setupIds: f.setupIds, tags: row.tags, mistakes: f.mistakes, emotion: f.emotion, notes: row.notes,
      screenshots: f.screenshots, checks: f.checks, reviewedAt: has0010 ? stamp ?? null : undefined,
    };
    putJournal(local);
    if (!opts.quiet && !(queue && opts.review)) flash("Saved.");
    return true;
  }, [form, id, userId, setupsReady, has0010, reviewedAt, putJournal, queue]);

  const update = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  function toggleCheck(sid: string, k: number) {
    const cur = new Set(form.checks[sid] ?? []);
    if (cur.has(k)) cur.delete(k); else cur.add(k);
    update({ checks: { ...form.checks, [sid]: [...cur].sort((a, b) => a - b) } });
  }

  const addImages = useCallback(async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length || !userId) return;
    setUploading(true);
    setMessage(null);
    const sb = getSupabase();
    const added: string[] = [];
    for (const file of images) {
      if (file.size > MAX_IMAGE_BYTES) { setMessage({ kind: "bad", text: `${file.name || "Image"} is over 6 MB.` }); continue; }
      const ext = file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "png";
      const path = `${userId}/${id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type });
      if (error) setMessage({ kind: "bad", text: `Upload failed: ${error.message}` });
      else added.push(path);
    }
    setUploading(false);
    if (added.length) {
      const next = [...form.screenshots, ...added];
      setForm((f) => ({ ...f, screenshots: next }));
      await save({ screenshots: next }, { quiet: true });
    }
  }, [form.screenshots, id, save, userId]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.some((f) => f.type.startsWith("image/"))) { e.preventDefault(); addImages(files); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addImages]);

  async function removeImage(path: string) {
    const next = form.screenshots.filter((p) => p !== path);
    setForm((f) => ({ ...f, screenshots: next }));
    await getSupabase().storage.from(BUCKET).remove([path]);
    await save({ screenshots: next }, { quiet: true });
  }

  async function deleteThisTrade() {
    if (!trade?.dbId) return;
    if (!window.confirm("Delete this trade? Its journal entry and chart are deleted too. This cannot be undone.")) return;
    const sb = getSupabase();
    try {
      const { data: files } = await sb.storage.from(BUCKET).list(`${userId}/${trade.dbId}`);
      if (files?.length) await sb.storage.from(BUCKET).remove(files.map((f: any) => `${userId}/${trade.dbId}/${f.name}`));
    } catch { /* the trade can still be deleted */ }
    const { error } = await sb.from("trades").delete().eq("id", trade.dbId);
    if (error) return setMessage({ kind: "bad", text: error.message });
    dropTrade(trade.dbId);
    if (queue) queue.onNext(false); else router.replace("/trades");
  }

  async function chartBlob(): Promise<Blob> {
    if (canvasRef.current) {
      const blob = await new Promise<Blob | null>((resolve) => canvasRef.current!.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not turn the chart into an image.");
      return blob;
    }
    const svg = svgRef.current;
    if (!svg) throw new Error("There is no chart to save.");
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.removeAttribute("style");
    clone.setAttribute("width", "1000");
    clone.setAttribute("height", "540");
    const xml = new XMLSerializer().serializeToString(clone);
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("Could not turn the chart into an image.")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = 2000;
    canvas.height = 1080;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not turn the chart into an image.");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Could not turn the chart into an image.");
    return blob;
  }

  async function saveChartToJournal() {
    if (!userId) return;
    setSavingChart(true);
    setMessage(null);
    try {
      const blob = await chartBlob();
      const path = `${userId}/${id}/chart.png`;
      const { error } = await getSupabase().storage.from(BUCKET).upload(path, blob, { contentType: "image/png", upsert: true });
      if (error) throw new Error(error.message);
      const next = form.screenshots.includes(path) ? form.screenshots : [path, ...form.screenshots];
      setForm((f) => ({ ...f, screenshots: next }));
      await save({ screenshots: next }, { quiet: true });
      flash("Chart saved to this trade's screenshots.");
    } catch (e) {
      setMessage({ kind: "bad", text: e instanceof Error ? e.message : "Could not save the chart." });
    } finally {
      setSavingChart(false);
    }
  }

  if (loading) return <div className="card muted">Loading the trade…</div>;
  if (!trade) {
    return (
      <div className="card">
        <div className="notice bad">{message?.text ?? "Trade not found."}</div>
        <p><Link href="/trades">Back to trades</Link></p>
      </div>
    );
  }

  const hold = Math.round((Date.parse(trade.closeTime + "Z") - Date.parse(trade.openTime + "Z")) / 1000);
  const chosen = setups.filter((s) => form.setupIds.includes(s.id) && (s.conditions?.length ?? 0) > 0);

  return (
    <div className="rv">
      <section className="card rv-head">
        <div className="rv-title">
          <span className={"side-tag " + trade.side}>{trade.side === "buy" ? "Long" : "Short"}</span>
          <h2>{trade.symbol} <span className="muted">{trade.volume} lots</span></h2>
          <b className={"rv-net " + cls(trade.net)}>{money(trade.net, true)}</b>
          {trade.rMultiple !== null && <span className={"chip " + (trade.rMultiple >= 0 ? "hot" : "cold")}>{num2(trade.rMultiple)}R</span>}
          {reviewedAt && <span className="chip done">Reviewed</span>}
          <span className="rv-spacer" />
          <Link href={`/chart?trade=${id}`} className="small">Open on live chart</Link>
        </div>
        <div className="pills">
          <span className="pill"><small>Entry</small>{trade.openPrice}<em>{shortStamp(trade.openTime)}</em></span>
          <span className="pill"><small>Exit</small>{trade.closePrice}{trade.exits.length > 1 ? " avg" : ""}<em>{shortStamp(trade.closeTime)}</em></span>
          <span className={"pill" + (trade.initialSl === null ? " none" : " stop")}><small>Stop at entry</small>{trade.initialSl ?? "not recorded"}</span>
          <span className={"pill" + (trade.initialTp === null ? " none" : " target")}><small>Target at entry</small>{trade.initialTp ?? "not recorded"}</span>
          <span className="pill"><small>Held</small>{duration(hold)}</span>
          <span className="pill"><small>Ended by</small>{EXIT_NAME[trade.exitReason ?? "manual"]}</span>
          <span className="pill"><small>Risk{trade.rBasis === "final" ? " (final stop)" : ""}</small>{trade.riskMoney === null ? "unknown" : money(trade.riskMoney)}</span>
          <span className="pill"><small>Costs</small>{money(trade.commission + trade.swap, true)}</span>
        </div>
        {trade.exits.length > 1 && (
          <p className="muted tiny">Closed in {trade.exits.length} parts: {trade.exits.map((e) => `${e.volume} lots @ ${e.price} (${shortStamp(e.time)})`).join(", ")}</p>
        )}
      </section>

      <div className="rv-grid">
        <section className="card rv-chart">
          <div className="chart-head">
            <h2>Chart</h2>
            {(chart || m1) && !journalMissing && (
              <button type="button" className="sm" onClick={saveChartToJournal} disabled={savingChart}>{savingChart ? "Saving…" : "Save this view to screenshots"}</button>
            )}
          </div>
          {m1 ? (
            <div className={"lc-wrap" + (full ? " lc-full" : "")}>
              <button type="button" className="chart-expand" onClick={() => setFull((v) => !v)}>{full ? "Close (Esc)" : "Full screen"}</button>
              <LiveChart m1={m1} symbol={trade.symbol} trades={nearby.length ? nearby : [trade]} selectedId={picked ?? trade.dbId ?? null} onSelect={setPicked} jump={{ id: trade.dbId ?? trade.externalId, n: 1 }} canvasRef={canvasRef} />
            </div>
          ) : chart ? (
            <TradeChart trade={trade} chart={chart} svgRef={svgRef} />
          ) : (
            <div className="rv-nochart muted small">
              No candles cover this trade yet. Connect MT5 (it sends candles from now on) or add a 1-minute bars file in <Link href="/data#candles">Data and sync</Link>. You can also paste your own screenshot on the right.
            </div>
          )}

        </section>

        {journalMissing ? (
          <div className="notice">The journal isn&apos;t switched on yet. Run <b>0002_journal.sql</b> in the Supabase SQL Editor, then reload this page.</div>
        ) : (
          <form className="card rv-form" onSubmit={(e) => { e.preventDefault(); save(undefined, { review: true }).then((ok) => ok && queue?.onNext(true)); }}>
            <div className="rv-score">
              <Ring frac={score ? score.ticked / score.total : 0} label={score ? `${score.ticked}/${score.total}` : "–"} sub="plan" />
              <div>
                <h3>Did it follow the plan?</h3>
                <p className="muted small">
                  {score ? "Tick each checklist item that was really there when you entered." : chosen.length === 0 && form.setupIds.length ? "These setups have no checklist yet. Add one in Strategy." : "Pick the setups this trade used. Their checklists appear below."}
                </p>
              </div>
            </div>

            <div className="field-block">
              <div className="fb-head">
                <span className="label">Setups</span>
                <Link href="/strategy#setups" className="small">Open strategy</Link>
              </div>
              {setupsReady ? (
                <SetupPicker setups={setups} value={form.setupIds} onChange={(ids) => update({ setupIds: ids })} showRules={false} />
              ) : (
                <div className="notice">The setups list is not switched on yet. Run <b>0004_candles_setups.sql</b> in Supabase, then reload.</div>
              )}
            </div>

            {chosen.length > 0 && (
              <div className="checklists">
                {chosen.map((s) => (
                  <fieldset key={s.id} className="cl">
                    <legend>{s.name}</legend>
                    {s.conditions!.map((c, k) => {
                      const on = (form.checks[s.id] ?? []).includes(k);
                      return (
                        <label key={k} className={"cl-item" + (on ? " on" : "")}>
                          <input type="checkbox" checked={on} onChange={() => toggleCheck(s.id, k)} />
                          <span className="cl-box" aria-hidden />
                          <span>{c}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                ))}
                {!has0010 && <p className="muted tiny">Ticks are kept once you run <b>0010_review.sql</b> in Supabase.</p>}
              </div>
            )}

            <div>
              <div className="label">Mistakes <span className="muted">(leave empty if it followed the plan)</span></div>
              <div className="chips">
                {knownMistakes.map((m) => {
                  const on = form.mistakes.includes(m);
                  return (
                    <button type="button" key={m} className={"chip mis" + (on ? " on" : "")} aria-pressed={on}
                      onClick={() => update({ mistakes: on ? form.mistakes.filter((x) => x !== m) : [...form.mistakes, m] })}>{m}</button>
                  );
                })}
              </div>
              <div className="add-row">
                <input value={newMistake} onChange={(e) => setNewMistake(e.target.value)} placeholder="Add your own, e.g. Took a weak sweep" aria-label="Add a mistake"
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const m = newMistake.trim(); if (m && !form.mistakes.includes(m)) update({ mistakes: [...form.mistakes, m] }); setNewMistake(""); } }} />
                <button type="button" className="sm" disabled={!newMistake.trim()} onClick={() => { const m = newMistake.trim(); if (m && !form.mistakes.includes(m)) update({ mistakes: [...form.mistakes, m] }); setNewMistake(""); }}>Add</button>
              </div>
            </div>

            <div>
              <div className="label">How did you feel going in?</div>
              <div className="chips">
                {EMOTIONS.map((label, i) => {
                  const on = form.emotion === i + 1;
                  return <button type="button" key={label} className={"chip feel f" + (i + 1) + (on ? " on" : "")} aria-pressed={on} onClick={() => update({ emotion: on ? null : i + 1 })}>{label}</button>;
                })}
              </div>
            </div>

            <label>
              Notes
              <textarea rows={4} value={form.notes} onChange={(e) => update({ notes: e.target.value })} placeholder="Why did you take it? What did you see? What would you do differently?" />
            </label>

            <label>
              <span>Tags, comma separated</span>
              <input value={form.tagsText} onChange={(e) => update({ tagsText: e.target.value })} placeholder="london open, news day" />
            </label>
            {tagSuggestions.length > 0 && (
              <div className="chips">
                {tagSuggestions.map((t) => <button type="button" key={t} className="chip" onClick={() => update({ tagsText: splitTags(form.tagsText + "," + t).join(", ") })}>+ {t}</button>)}
              </div>
            )}

            <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addImages([...e.dataTransfer.files]); }}>
              {uploading ? "Uploading…" : "Paste a screenshot (Ctrl+V), drop images here, or "}
              {!uploading && (
                <label className="filebtn">choose files<input type="file" accept="image/*" multiple hidden onChange={(e) => { addImages([...(e.target.files ?? [])]); e.target.value = ""; }} /></label>
              )}
            </div>

          {form.screenshots.length > 0 && (
              <div className="shots">
                {form.screenshots.map((p) => (
                  <figure key={p}>
                    {urls[p] ? (
                      <a href={urls[p]} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={urls[p]} alt="Trade screenshot" />
                      </a>
                    ) : <div className="shot-wait muted small">Loading…</div>}
                    <button type="button" className="link" onClick={() => removeImage(p)}>Remove</button>
                  </figure>
                ))}
              </div>
            )}

            {message && <div className={message.kind === "bad" ? "notice bad" : "notice"}>{message.text}</div>}
            {!has0010 && <p className="muted tiny">Run <b>0010_review.sql</b> in Supabase to keep checklist ticks and the review date. Notes, setups and mistakes save already.</p>}

            <div className="rv-actions">
              {queue && <span className="muted small">{queue.pos + 1} of {queue.total}</span>}
              {queue?.onPrev && <button type="button" onClick={queue.onPrev}>Back</button>}
              {queue && <button type="button" onClick={() => queue.onNext(false)}>Skip</button>}
              <span className="rv-spacer" />
              <button type="button" className="link danger" onClick={deleteThisTrade}>Delete trade</button>
              <button className="primary" disabled={saving || uploading}>{saving ? "Saving…" : queue ? "Save and next" : reviewedAt ? "Save" : "Save review"}</button>
            </div>
          </form>
        )}
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
