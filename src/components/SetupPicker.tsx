"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { groupSetups, type Setup } from "@/lib/setups";

/**
 * Pick the setups a trade used. Only the chosen ones are shown; the rest live in a
 * searchable list that opens from the "Add a setup" box, so the pane stays calm.
 */
export function SetupPicker({ setups, value, onChange, showRules = true }: { setups: Setup[]; value: string[]; onChange: (ids: string[]) => void; showRules?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const needle = q.trim().toLowerCase();
  const left = useMemo(
    () => setups.filter((s) => !value.includes(s.id) && (!needle || `${s.name} ${s.category ?? ""}`.toLowerCase().includes(needle))),
    [setups, value, needle],
  );
  const groups = useMemo(() => groupSetups(left), [left]);
  const flat = groups.flatMap((g) => g.items);
  useEffect(() => setHi(0), [needle, open]);

  if (!setups.length) return <p className="muted small">No setups yet. Add them in Strategy.</p>;

  const chosen = value.map((id) => setups.find((s) => s.id === id)).filter(Boolean) as Setup[];
  const add = (id: string) => { onChange([...value, id]); setQ(""); input.current?.focus(); };
  const remove = (id: string) => onChange(value.filter((x) => x !== id));
  const withRules = showRules ? chosen.filter((s) => s.note || s.conditions?.length) : [];

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, flat.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (open && flat[hi]) add(flat[hi].id); }
    else if (e.key === "Escape") setOpen(false);
    else if (e.key === "Backspace" && !q && value.length) remove(value[value.length - 1]);
  }

  let k = -1;
  return (
    <div className="sp2" ref={box}>
      {chosen.length > 0 && (
        <div className="sp2-chosen">
          {chosen.map((s) => (
            <span key={s.id} className="sp2-tag">
              <span>{s.name}</span>
              <button type="button" aria-label={`Remove ${s.name}`} onClick={() => remove(s.id)}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className="sp2-field">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
        <input
          ref={input}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
          placeholder={chosen.length ? "Add another setup" : "Add a setup"}
          role="combobox"
          aria-expanded={open}
          aria-controls="sp2-list"
          aria-label="Add a setup"
        />
      </div>
      {open && (
        <div className="sp2-pop" id="sp2-list" role="listbox">
          {flat.length === 0 ? (
            <p className="muted small sp2-none">{needle ? `No setup matches “${q}”.` : "Every setup is already picked."}</p>
          ) : groups.map((g) => (
            <div key={g.category} className="sp2-group">
              <div className="sp2-cat">{g.category}</div>
              {g.items.map((s) => {
                k++;
                const idx = k;
                return (
                  <button type="button" key={s.id} role="option" aria-selected={idx === hi} className={"sp2-opt" + (idx === hi ? " hi" : "")}
                    onMouseEnter={() => setHi(idx)} onMouseDown={(e) => e.preventDefault()} onClick={() => add(s.id)}>
                    <span>{s.name}</span>
                    {(s.conditions?.length ?? 0) > 0 && <small>{s.conditions!.length} checks</small>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {withRules.length > 0 && (
        <ul className="sp-rules">
          {withRules.map((s) => (
            <li key={s.id}>
              <b>{s.name}:</b> <span className="muted">{s.note}</span>
              {s.conditions && s.conditions.length > 0 && <ul className="check sm">{s.conditions.map((c, i) => <li key={i}>{c}</li>)}</ul>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
