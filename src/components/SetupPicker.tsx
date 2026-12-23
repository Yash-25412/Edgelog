"use client";

import { useState } from "react";
import { groupSetups, type Setup } from "@/lib/setups";

/** Toggle chips, grouped by category. A trade can carry several setups. */
export function SetupPicker({ setups, value, onChange, showRules = true }: { setups: Setup[]; value: string[]; onChange: (ids: string[]) => void; showRules?: boolean }) {
  const [q, setQ] = useState("");
  if (!setups.length) return <p className="muted small">No setups yet. Add them in Strategy.</p>;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? setups.filter((s) => value.includes(s.id) || `${s.name} ${s.category ?? ""}`.toLowerCase().includes(needle)) : setups;
  const chosen = !showRules ? [] : setups.filter((s) => value.includes(s.id) && (s.note || s.conditions?.length));
  return (
    <div className="sp">
      {setups.length > 10 && (
        <input type="search" className="sp-find" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find a setup (${setups.length})`} aria-label="Find a setup" />
      )}
      {shown.length === 0 && <p className="muted small">No setup matches “{q}”.</p>}
      {groupSetups(shown).map((g) => (
        <div key={g.category} className="sp-group">
          <span className="sp-cat">{g.category}</span>
          <div className="chips">
            {g.items.map((s) => (
              <button type="button" key={s.id} className={"chip sp-chip" + (value.includes(s.id) ? " on" : "")} title={s.note ?? ""} aria-pressed={value.includes(s.id)} onClick={() => toggle(s.id)}>
                {value.includes(s.id) ? "✓ " : ""}{s.name}
              </button>
            ))}
          </div>
        </div>
      ))}
      {chosen.length > 0 && (
        <ul className="sp-rules">
          {chosen.map((s) => (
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
