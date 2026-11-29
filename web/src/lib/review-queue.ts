import type { TrainingItem } from "@/lib/types";

/** The review queue tabs: flagged items awaiting a decision, verified items with no flags, or everything. */
export const REVIEW_FILTERS = ["attention", "ready", "all"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

export function isReviewFilter(value: string): value is ReviewFilter {
  return (REVIEW_FILTERS as readonly string[]).includes(value);
}

/**
 * Narrows the review queue by tab and document, keeping the order `listReviewQueue` returned
 * (flagged first). Pure: the page loads the queue once and filters it here, so the logic is unit-tested.
 */
export function filterReviewQueue(items: readonly TrainingItem[], filter: ReviewFilter, documentId: string | null): TrainingItem[] {
  return items.filter((item) => {
    if (documentId !== null && item.documentId !== documentId) return false;
    if (filter === "attention") return item.flags.length > 0 && (item.status === "draft" || item.status === "verified");
    if (filter === "ready") return item.status === "verified" && item.flags.length === 0;
    return true;
  });
}