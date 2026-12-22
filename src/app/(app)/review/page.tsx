"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useApp } from "@/lib/appdata";
import { PageHead } from "@/components/AppShell";
import { TradeReview } from "@/components/TradeReview";

export default function ReviewPage() {
  return (
    <Suspense fallback={<div className="page"><div className="card muted">Loading…</div></div>}>
      <ReviewInner />
    </Suspense>
  );
}

function ReviewInner() {
  const { queue, journal, journalReady, tradesLoading, streak, selected } = useApp();
  const want = useSearchParams().get("trade");
  // The queue as it was when the page opened, so saving a trade does not reshuffle it.
  const [ids, setIds] = useState<string[] | null>(null);
  const [pos, setPos] = useState(0);
  const [done, setDone] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  // another account chosen in the menu: start a new round for it
  useEffect(() => { setIds(null); setPos(0); setDone(0); }, [selected]);

  useEffect(() => {
    if (ids || tradesLoading || !journalReady || !journal) return;
    const list = queue.map((t) => t.dbId!).filter(Boolean);
    const at = want ? list.indexOf(want) : -1;
    setIds(want && at < 0 ? [want, ...list] : list);
    setPos(Math.max(at, 0));
  }, [ids, queue, tradesLoading, journal, journalReady, want]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  if (journalReady && journal === null) {
    return (
      <div className="page">
        <PageHead title="Review" />
        <div className="notice">The journal isn&apos;t switched on yet. Run <b>0002_journal.sql</b> in the Supabase SQL Editor, then reload.</div>
      </div>
    );
  }
  if (!ids) return <div className="page"><div className="card muted">Loading your review queue…</div></div>;

  const left = Math.max(ids.length - pos, 0);
  if (pos >= ids.length) {
    return (
      <div className="page">
        <PageHead title="Review" />
        <section className="card caught">
          <div className="caught-mark" aria-hidden>✓</div>
          <h2>{done ? `${done} ${done === 1 ? "trade" : "trades"} reviewed. You are caught up.` : "Nothing waiting. You are caught up."}</h2>
          <p className="muted">{streak.days > 0 ? `Review streak: ${streak.days} trading ${streak.days === 1 ? "day" : "days"} in a row.` : "New trades land here as they close."}</p>
          <div className="row-btns">
            <Link href="/analytics" className="linkbtn primary">See what the reviews say</Link>
            <Link href="/trades" className="linkbtn">All trades</Link>
            {ids.length > 0 && <button type="button" onClick={() => setPos(0)}>Go through skipped ones again</button>}
          </div>
        </section>
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="page">
      <PageHead title="Review" sub={`${left} ${left === 1 ? "trade" : "trades"} left in this round, newest first.`}>
        <span className="q-progress" aria-label={`${pos} of ${ids.length} done`}><i style={{ width: `${(pos / Math.max(ids.length, 1)) * 100}%` }} /></span>
      </PageHead>
      <TradeReview
        key={ids[pos]}
        id={ids[pos]}
        queue={{
          pos,
          total: ids.length,
          onNext: (saved) => { if (saved) { setDone((n) => n + 1); setToast("Saved. On to the next one."); } setPos((p) => p + 1); window.scrollTo({ top: 0 }); },
          onPrev: pos > 0 ? () => setPos((p) => p - 1) : null,
        }}
      />
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
