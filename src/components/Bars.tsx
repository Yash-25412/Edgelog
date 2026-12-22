"use client";

import type { Bucket } from "@/lib/engine/analytics";
import { money, num2, pct } from "@/lib/format";

const cls = (n: number | null) => (n === null || n === 0 ? "" : n > 0 ? "pos" : "neg");

/** Diverging bars of net P&L per group, best and worst glowing, small samples flagged. */
export function Bars({ title, note, rows, label }: { title: string; note?: string; rows: Bucket[]; label?: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  const best = rows.length ? rows.reduce((a, b) => (b.net > a.net ? b : a)).key : null;
  const worst = rows.length ? rows.reduce((a, b) => (b.net < a.net ? b : a)).key : null;
  return (
    <section className="card bars-card">
      <h2>{title}</h2>
      {note && <p className="muted small bars-note">{note}</p>}
      {rows.length >= 2 && (() => {
        const L = (k: string) => (label ? label(k) : k);
        const best = rows.reduce((a, b) => (b.net > a.net ? b : a)), worst = rows.reduce((a, b) => (b.net < a.net ? b : a));
        const thin = [best, worst].some((r) => r.confidence !== "ok");
        return (
          <p className="says">
            <span className="pos">Best: {L(best.key)} {money(best.net, true)} ({best.n})</span>
            {worst.net < 0 && <span className="neg"> · Worst: {L(worst.key)} {money(worst.net, true)} ({worst.n})</span>}
            {thin && <em className="conf"> small sample, treat as a question</em>}
          </p>
        );
      })()}
      {rows.length === 0 ? (
        <p className="muted small">Nothing here yet.</p>
      ) : (
        <div className="bars">
          <div className="bars-row bars-head">
            <span />
            <span>Net P&amp;L</span>
            <span className="r">Trades</span>
            <span className="r">Win</span>
            <span className="r">Avg R</span>
          </div>
          {rows.map((r, idx) => {
            const w = (Math.abs(r.net) / max) * 50;
            return (
              <div key={r.key} className={"bars-row hov" + (r.confidence === "very low" ? " faint" : "") + (r.key === best && r.net > 0 ? " glow-up" : "") + (r.key === worst && r.net < 0 ? " glow-down" : "")}>
                <span className="bars-label">{label ? label(r.key) : r.key}</span>
                <span className="bars-track" title={`${money(r.net, true)} over ${r.n} trades`}>
                  <i className="bars-mid" />
                  <i className={"bars-bar " + (r.net >= 0 ? "up" : "down")} style={{ ...(r.net >= 0 ? { left: "50%", width: `${w}%`, transformOrigin: "left" } : { left: `${50 - w}%`, width: `${w}%`, transformOrigin: "right" }), animationDelay: `${idx * 45}ms` }} />
                  <b className={"bars-val " + cls(r.net)}>{money(r.net, true)}</b>
                </span>
                <span className="r">
                  {r.n}
                  {r.confidence !== "ok" && <em className="conf" title="Small sample: treat as a question, not a conclusion">{r.confidence}</em>}
                </span>
                <span className="r">{pct(r.winRate)}</span>
                <span className="r">{r.avgR === null ? "–" : num2(r.avgR)}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
