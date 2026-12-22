"use client";

import { useEffect, useState } from "react";
import { parseRefs, refsLabel, type Item } from "@/lib/engine/strategy";

/* ---------- full-screen picture viewer ---------- */

export interface LightboxImage {
  src: string;
  name: string;
  description?: string;
}

/** Full-screen viewer: arrows / ← → to move, Esc or click outside to close. */
export function Lightbox({ images, start, onClose }: { images: LightboxImage[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((x) => Math.min(images.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [images.length, onClose]);
  const img = images[i];
  if (!img) return null;
  return (
    <div className="lb" role="dialog" aria-modal="true" aria-label={img.name || "Picture"} onClick={onClose}>
      <figure onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={img.src} alt={img.name || "Picture"} />
        <figcaption>
          <b>{img.name || "Untitled"}</b>
          {img.description && <span className="muted">{img.description}</span>}
          {images.length > 1 && <span className="muted small">{i + 1} / {images.length}</span>}
        </figcaption>
      </figure>
      {i > 0 && <button type="button" className="lb-nav prev" aria-label="Previous picture" onClick={(e) => { e.stopPropagation(); setI(i - 1); }}>‹</button>}
      {i < images.length - 1 && <button type="button" className="lb-nav next" aria-label="Next picture" onClick={(e) => { e.stopPropagation(); setI(i + 1); }}>›</button>}
      <button type="button" className="lb-close" aria-label="Close" onClick={onClose}>✕</button>
    </div>
  );
}

/* ---------- list editors ---------- */

const move = <T,>(list: T[], i: number, d: number) => {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

/** One line per entry (principles, checklist items, open questions). */
export function LinesEditor({ value, onChange, placeholder, label }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; label: string }) {
  return (
    <div className="le">
      <div className="label">{label}</div>
      {value.map((line, i) => (
        <div key={i} className="le-row">
          <input value={line} onChange={(e) => onChange(value.map((x, k) => (k === i ? e.target.value : x)))} placeholder={placeholder} aria-label={`${label} ${i + 1}`} />
          <button type="button" className="icon" title="Move up" aria-label="Move up" onClick={() => onChange(move(value, i, -1))}>↑</button>
          <button type="button" className="icon" title="Move down" aria-label="Move down" onClick={() => onChange(move(value, i, 1))}>↓</button>
          <button type="button" className="icon danger" title="Remove" aria-label="Remove" onClick={() => onChange(value.filter((_, k) => k !== i))}>✕</button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange([...value, ""])}>+ Add line</button>
    </div>
  );
}

/** Title + text + rule numbers per entry (workflow steps, glossary terms). */
export function ItemsEditor({ value, onChange, titleLabel, bodyLabel }: { value: Item[]; onChange: (v: Item[]) => void; titleLabel: string; bodyLabel: string }) {
  const [refText, setRefText] = useState<string[]>(value.map((v) => v.refs.join(", ")));
  useEffect(() => { if (refText.length !== value.length) setRefText(value.map((v) => v.refs.join(", "))); }, [value, refText.length]);
  const set = (i: number, patch: Partial<Item>) => onChange(value.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (
    <div className="ie">
      {value.map((it, i) => (
        <div key={i} className="ie-row">
          <span className="ie-n">{i + 1}</span>
          <div className="ie-fields">
            <input value={it.title} onChange={(e) => set(i, { title: e.target.value })} placeholder={titleLabel} aria-label={titleLabel} />
            <textarea rows={2} value={it.body} onChange={(e) => set(i, { body: e.target.value })} placeholder={bodyLabel} aria-label={bodyLabel} />
            <input
              className="ie-refs"
              value={refText[i] ?? ""}
              onChange={(e) => { setRefText(refText.map((x, k) => (k === i ? e.target.value : x))); set(i, { refs: parseRefs(e.target.value) }); }}
              placeholder="Rule numbers, e.g. 7, 9-11"
              aria-label="Rule numbers"
            />
          </div>
          <div className="ie-act">
            <button type="button" className="icon" aria-label="Move up" onClick={() => { onChange(move(value, i, -1)); setRefText(move(refText, i, -1)); }}>↑</button>
            <button type="button" className="icon" aria-label="Move down" onClick={() => { onChange(move(value, i, 1)); setRefText(move(refText, i, 1)); }}>↓</button>
            <button type="button" className="icon danger" aria-label="Remove" onClick={() => { onChange(value.filter((_, k) => k !== i)); setRefText(refText.filter((_, k) => k !== i)); }}>✕</button>
          </div>
        </div>
      ))}
      <button type="button" className="link" onClick={() => { onChange([...value, { title: "", body: "", refs: [] }]); setRefText([...refText, ""]); }}>+ Add</button>
    </div>
  );
}

/** Clickable rule-number chip(s): "Rules 7, 9-11". */
export function RuleRefs({ refs, onOpen }: { refs: number[]; onOpen?: (n: number) => void }) {
  if (!refs.length) return null;
  if (!onOpen) return <span className="rref">{refsLabel(refs)}</span>;
  // runs of 3+ consecutive rules collapse into one chip ("R1–6") that opens the first of them
  const sorted = [...new Set(refs)].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const n of sorted) {
    const last = runs[runs.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  const chips = runs.flatMap(([a, b]) => (b - a >= 2 ? [[a, b] as [number, number]] : Array.from({ length: b - a + 1 }, (_, k) => [a + k, a + k] as [number, number])));
  return (
    <span className="rrefs">
      {chips.map(([a, b]) => (
        <button type="button" key={a} className="rref" onClick={() => onOpen(a)} title={a === b ? `Open rule ${a}` : `Rules ${a} to ${b}: open rule ${a}`}>{a === b ? `R${a}` : `R${a}–${b}`}</button>
      ))}
    </span>
  );
}

/** Picks images from paste (Ctrl+V), drop or a file chooser. */
export function ImageDrop({ onFiles, busy, label }: { onFiles: (files: File[]) => void; busy?: boolean; label: string }) {
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      if (files.length) { e.preventDefault(); onFiles(files); }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [onFiles]);
  return (
    <div
      className="drop"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); onFiles([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"))); }}
    >
      {busy ? "Uploading…" : <>{label} Paste (Ctrl+V), drop images here, or{" "}
        <label className="filebtn">choose files<input type="file" accept="image/*" multiple hidden onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} /></label></>}
    </div>
  );
}
