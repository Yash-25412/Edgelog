"use client";

import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { Calendar } from "@/components/Calendar";

function DayNotes({ day }: { day: string }) {
  const { has0010, dayNotes, saveDayNote } = useApp();
  const saved = dayNotes.get(day);
  const [plan, setPlan] = useState(saved?.plan ?? "");
  const [lesson, setLesson] = useState(saved?.lesson ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setPlan(saved?.plan ?? ""); setLesson(saved?.lesson ?? ""); setMsg(null); }, [day, saved?.plan, saved?.lesson]);
  if (!has0010) return <p className="muted small day-notes">Run <b>0010_review.sql</b> in Supabase to write a plan and a lesson for each day.</p>;
  const dirty = plan !== (saved?.plan ?? "") || lesson !== (saved?.lesson ?? "");
  return (
    <form className="day-notes" onSubmit={async (e) => { e.preventDefault(); const err = await saveDayNote(day, { plan, lesson }); setMsg(err ? { ok: false, text: err } : { ok: true, text: "Saved." }); }}>
      <label>Lesson of the day<textarea rows={3} value={lesson} onChange={(e) => setLesson(e.target.value)} placeholder="One thing to keep doing, or stop doing, after this session." /></label>
      <label>Plan written for this day<textarea rows={2} value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="What you planned before the session." /></label>
      <div className="row-btns">
        <button className="primary sm" disabled={!dirty}>Save notes</button>
        {msg && <span className={msg.ok ? "pos small" : "neg small"}>{msg.text}</span>}
      </div>
    </form>
  );
}

export default function CalendarPage() {
  const { trades, tradesLoading, dayNotes } = useApp();
  const marked = useMemo(() => new Set([...dayNotes.values()].filter((n) => n.lesson || n.plan).map((n) => n.day)), [dayNotes]);
  return (
    <div className="page">
      <PageHead title="Calendar" sub="Daily P&L by the broker day each trade closed. Hover a day for its trades, click it for the details and your notes." />
      {tradesLoading ? <div className="card muted">Loading your trades…</div> : trades.length === 0 ? (
        <div className="card muted">No trades yet. Add some in Data and sync.</div>
      ) : (
        <Calendar trades={trades} marked={marked} dayExtra={(d) => <DayNotes day={d} />} />
      )}
    </div>
  );
}
