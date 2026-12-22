"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { BUCKET } from "@/lib/journal";
import { parseRefs } from "@/lib/engine/strategy";
import { addShot, deleteSetup, setupToRow, type Rule, type SetupFull, type Shot } from "@/lib/strategy";
import { ImageDrop, Lightbox, LinesEditor, RuleRefs, type LightboxImage } from "@/components/StrategyParts";

const blank = (strategyId: string | null, category: string, sortOrder: number): SetupFull => ({
  id: "", strategyId, name: "", category, description: "", conditions: [], entry: "", stop: "", target: "", refs: [], sortOrder,
});

/**
 * Side panel for one setup: pictures with name and description, what it is, the checklist, entry / stop / target
 * and the rules it uses. "Edit" switches the same panel into a form. A setup with id "" is a new one.
 */
export function SetupPanel({
  setup, shots, rules, urls, userId, categories, allNames, onClose, onChanged, onOpenRule,
}: {
  setup: SetupFull;
  shots: Shot[];
  rules: Rule[];
  urls: Record<string, string>;
  userId: string;
  categories: string[];
  allNames: { id: string; name: string }[];
  onClose: () => void;
  onChanged: (openId?: string | null) => void;
  onOpenRule: (n: number) => void;
}) {
  const isNew = !setup.id;
  const [editing, setEditing] = useState(isNew);
  const [d, setD] = useState<SetupFull>(setup);
  const [refText, setRefText] = useState(setup.refs.join(", "));
  const [pic, setPic] = useState(0);
  const [box, setBox] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [shotEdits, setShotEdits] = useState<Record<string, { name: string; description: string }>>({});

  useEffect(() => { setD(setup); setRefText(setup.refs.join(", ")); setEditing(!setup.id); setPic(0); setMsg(null); }, [setup]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && box === null && !editing) onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [box, editing, onClose]);

  const mine = shots.filter((s) => s.setupId === setup.id).sort((a, b) => a.sortOrder - b.sortOrder);
  const images: LightboxImage[] = mine.filter((s) => urls[s.path]).map((s) => ({ src: urls[s.path], name: s.name, description: s.description }));
  const current = mine[Math.min(pic, Math.max(0, mine.length - 1))];
  const ruleBy = new Map(rules.map((r) => [r.number, r]));

  async function save() {
    setMsg(null);
    const name = d.name.trim();
    if (!name) return setMsg({ kind: "bad", text: "Give the setup a name." });
    if (allNames.some((s) => s.id !== setup.id && s.name.trim().toLowerCase() === name.toLowerCase())) return setMsg({ kind: "bad", text: `You already have a setup called "${name}".` });
    setBusy(true);
    const sb = getSupabase();
    const row = setupToRow({ ...d, refs: parseRefs(refText) });
    const res = isNew ? await sb.from("setups").insert({ ...row, user_id: userId }).select("id").single() : await sb.from("setups").update(row).eq("id", setup.id).select("id").single();
    setBusy(false);
    if (res.error) return setMsg({ kind: "bad", text: res.error.message });
    setEditing(false);
    onChanged(res.data.id);
  }

  async function remove() {
    if (!window.confirm(`Delete the setup "${setup.name}"? Its screenshots are deleted and it is removed from every trade that uses it. The trades themselves are not touched.`)) return;
    setBusy(true);
    const err = await deleteSetup(getSupabase(), setup.id, shots);
    setBusy(false);
    if (err) return setMsg({ kind: "bad", text: err });
    onChanged(null);
  }

  const upload = useCallback(async (files: File[]) => {
    if (!files.length || !setup.id) return;
    setBusy(true);
    setMsg(null);
    const sb = getSupabase();
    let n = mine.length;
    for (const f of files) {
      const err = await addShot(sb, userId, setup.id, f, f.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " "), "", n++);
      if (err) { setMsg({ kind: "bad", text: err }); break; }
    }
    setBusy(false);
    onChanged(setup.id);
  }, [mine.length, onChanged, setup.id, userId]);

  async function saveShot(s: Shot) {
    const e = shotEdits[s.id];
    if (!e) return;
    const { error } = await getSupabase().from("setup_shots").update({ name: e.name.trim(), description: e.description.trim() || null }).eq("id", s.id);
    if (error) return setMsg({ kind: "bad", text: error.message });
    setShotEdits(({ [s.id]: _, ...rest }) => rest);
    onChanged(setup.id);
  }
  async function moveShot(i: number, dir: number) {
    const j = i + dir;
    if (j < 0 || j >= mine.length) return;
    const sb = getSupabase();
    await Promise.all([sb.from("setup_shots").update({ sort_order: j }).eq("id", mine[i].id), sb.from("setup_shots").update({ sort_order: i }).eq("id", mine[j].id)]);
    onChanged(setup.id);
  }
  async function removeShot(s: Shot) {
    if (!window.confirm(`Delete the screenshot "${s.name || "untitled"}"?`)) return;
    const sb = getSupabase();
    const { error } = await sb.from("setup_shots").delete().eq("id", s.id);
    if (error) return setMsg({ kind: "bad", text: error.message });
    await sb.storage.from(BUCKET).remove([s.path]);
    setPic(0);
    onChanged(setup.id);
  }

  return (
    <div className="sheet-wrap" onClick={() => !editing && onClose()}>
      <aside className="sheet" role="dialog" aria-modal="true" aria-label={setup.name || "New setup"} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <div>
            <span className="eyebrow">{(editing ? d.category : setup.category) || "Setup"}</span>
            <h2>{isNew ? "New setup" : setup.name}</h2>
          </div>
          <div className="sheet-actions">
            {!editing && <button type="button" onClick={() => setEditing(true)}>Edit</button>}
            {!editing && !isNew && <button type="button" className="danger" disabled={busy} onClick={remove}>Delete</button>}
            <button type="button" className="icon" aria-label="Close" onClick={onClose}>✕</button>
          </div>
        </header>

        {msg && <div className={msg.kind === "bad" ? "notice bad" : "notice"}>{msg.text}</div>}

        {editing ? (
          <div className="sheet-form">
            <div className="row2">
              <label>Name<input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Double bottom at support" /></label>
              <label>Group
                <input list="setup-groups" value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })} />
                <datalist id="setup-groups">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              </label>
            </div>
            <label>What it is<textarea rows={3} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder="One or two sentences. This is also the hint shown when you tag a trade." /></label>
            <LinesEditor label="Checklist: what must be true" value={d.conditions} onChange={(v) => setD({ ...d, conditions: v })} placeholder="e.g. Price closed back above the level" />
            <label>Entry<textarea rows={2} value={d.entry} onChange={(e) => setD({ ...d, entry: e.target.value })} /></label>
            <label>Stop loss<textarea rows={2} value={d.stop} onChange={(e) => setD({ ...d, stop: e.target.value })} /></label>
            <label>Target<textarea rows={2} value={d.target} onChange={(e) => setD({ ...d, target: e.target.value })} /></label>
            <label>Rules it uses (numbers)<input value={refText} onChange={(e) => setRefText(e.target.value)} placeholder="e.g. 7, 13, 21" /></label>
            <div className="row-btns">
              <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : isNew ? "Create setup" : "Save"}</button>
              <button type="button" onClick={() => (isNew ? onClose() : (setEditing(false), setD(setup), setRefText(setup.refs.join(", "))))}>Cancel</button>
            </div>
            {isNew && <p className="muted small">Add screenshots after the setup is created.</p>}
          </div>
        ) : (
          <div className="sheet-body">
            <section className="gallery">
              {current && urls[current.path] ? (
                <>
                  <button type="button" className="g-main" onClick={() => setBox(images.findIndex((x) => x.src === urls[current.path]))} aria-label="Open picture full screen">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={urls[current.path]} alt={current.name || setup.name} />
                    <span className="g-zoom">⤢</span>
                  </button>
                  <div className="g-cap">
                    <b>{current.name || "Untitled"}</b>
                    {current.description && <p className="muted">{current.description}</p>}
                  </div>
                </>
              ) : mine.length ? (
                <div className="g-empty muted small">Loading pictures…</div>
              ) : (
                <div className="g-empty muted small">No screenshots yet. Add your best examples below.</div>
              )}
              {mine.length > 1 && (
                <div className="g-strip">
                  {mine.map((s, i) => (
                    <button type="button" key={s.id} className={"g-thumb" + (s === current ? " on" : "")} onClick={() => setPic(i)} title={s.name}>
                      {urls[s.path] ? <img src={urls[s.path]} alt={s.name} /> : <span />}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {setup.description && <p className="lead">{setup.description}</p>}

            {setup.conditions.length > 0 && (
              <section>
                <h3>Checklist</h3>
                <ul className="check">{setup.conditions.map((c, i) => <li key={i}>{c}</li>)}</ul>
              </section>
            )}

            {(setup.entry || setup.stop || setup.target) && (
              <section className="est">
                {setup.entry && <div><span>Entry</span><p>{setup.entry}</p></div>}
                {setup.stop && <div><span>Stop loss</span><p>{setup.stop}</p></div>}
                {setup.target && <div><span>Target</span><p>{setup.target}</p></div>}
              </section>
            )}

            {setup.refs.length > 0 && (
              <section>
                <h3>Rules it uses</h3>
                <ul className="rule-links">
                  {setup.refs.map((n) => (
                    <li key={n}><button type="button" className="link-plain" onClick={() => onOpenRule(n)}><RuleRefs refs={[n]} /> {ruleBy.get(n)?.title ?? <span className="muted">not in this strategy</span>}</button></li>
                  ))}
                </ul>
              </section>
            )}

            {!isNew && (
              <section>
                <h3>Screenshots <span className="muted small">({mine.length})</span></h3>
                <ImageDrop onFiles={upload} busy={busy} label="Add a screenshot:" />
                {mine.length > 0 && (
                  <ul className="shot-list">
                    {mine.map((s, i) => {
                      const e = shotEdits[s.id];
                      return (
                        <li key={s.id}>
                          <button type="button" className="sl-thumb" onClick={() => setPic(i)} aria-label={`Show ${s.name || "screenshot"}`}>{urls[s.path] ? <img src={urls[s.path]} alt="" /> : <span />}</button>
                          <div className="sl-fields">
                            <input value={e ? e.name : s.name} placeholder="Name" aria-label="Screenshot name" onChange={(ev) => setShotEdits({ ...shotEdits, [s.id]: { name: ev.target.value, description: e ? e.description : s.description } })} />
                            <textarea rows={2} value={e ? e.description : s.description} placeholder="Description: what to notice in this picture" aria-label="Screenshot description" onChange={(ev) => setShotEdits({ ...shotEdits, [s.id]: { name: e ? e.name : s.name, description: ev.target.value } })} />
                            {e && <button type="button" className="primary sm" onClick={() => saveShot(s)}>Save</button>}
                          </div>
                          <div className="sl-act">
                            <button type="button" className="icon" aria-label="Move up" onClick={() => moveShot(i, -1)}>↑</button>
                            <button type="button" className="icon" aria-label="Move down" onClick={() => moveShot(i, 1)}>↓</button>
                            <button type="button" className="icon danger" aria-label="Delete screenshot" onClick={() => removeShot(s)}>✕</button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </aside>
      {box !== null && box >= 0 && <Lightbox images={images} start={box} onClose={() => setBox(null)} />}
    </div>
  );
}

export { blank as blankSetup };
