"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { PageHead } from "@/components/AppShell";
import { TradeReview } from "@/components/TradeReview";

export default function TradePage() {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="page">
      <PageHead title="Trade review" sub="Everything about one trade: the chart, the plan check and your notes.">
        <Link href="/trades" className="linkbtn">Back to trades</Link>
      </PageHead>
      <TradeReview id={id} />
    </div>
  );
}
