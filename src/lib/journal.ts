/* eslint-disable @typescript-eslint/no-explicit-any */

export const BUCKET = "trade-screenshots";

export interface Journal {
  tradeId: string;
  /** Legacy single free-text setup (before the setups list). */
  setup: string | null;
  setupIds: string[];
  tags: string[];
  mistakes: string[];
  emotion: number | null;
  notes: string | null;
  screenshots: string[];
  /** setup id -> positions in that setup's checklist that were met (0010). */
  checks: Record<string, number[]>;
  /** When the trade was reviewed. Undefined when 0010_review.sql has not been run. */
  reviewedAt: string | null | undefined;
}

export const MISTAKES = [
  "Moved stop",
  "No stop",
  "Revenge trade",
  "Oversized",
  "Chased entry",
  "Entered early",
  "Exited early",
  "Held a loser",
  "Overtrading",
  "Broke plan",
];

export const EMOTIONS = ["Calm", "Fine", "Uneasy", "Frustrated", "Tilted"];

export function rowToJournal(r: any): Journal {
  return {
    tradeId: r.trade_id,
    setup: r.setup ?? null,
    setupIds: r.setup_ids ?? [],
    tags: r.tags ?? [],
    mistakes: r.mistakes ?? [],
    emotion: r.emotion ?? null,
    notes: r.notes ?? null,
    screenshots: r.screenshots ?? [],
    checks: r.checks && typeof r.checks === "object" ? r.checks : {},
    reviewedAt: "reviewed_at" in r ? r.reviewed_at : undefined,
  };
}

/** Anything written in the entry. */
export const hasContent = (j: Journal) =>
  !!(j.notes || j.setup || j.setupIds.length || j.tags.length || j.mistakes.length || j.emotion || j.screenshots.length);

/** Reviewed = marked reviewed (0010), or before 0010 any journal content at all. */
export function isReviewed(j: Journal | undefined): boolean {
  if (!j) return false;
  return j.reviewedAt === undefined ? hasContent(j) : !!j.reviewedAt;
}
