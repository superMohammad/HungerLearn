/**
 * Pure publication rules shared by the app (pipeline.ts, review.ts) and the generation eval
 * (generation-eval.ts), so the eval scores the rules the app really applies. No DB, no server-only.
 */
import type { ItemStatus, PackageStatus } from "@/lib/types";

/** Flags and first status of a freshly generated item: clean items are verified, flagged ones stay drafts. */
export function initialItemState(packageStatus: PackageStatus, itemFlags: string[]): { flags: string[]; status: ItemStatus } {
  const flags = packageStatus === "needs_human" ? [...new Set([...itemFlags, "needs_human"])] : itemFlags;
  return { flags, status: flags.length === 0 ? "verified" : "draft" };
}

/**
 * Flags that refuse publication: a failed deterministic check (quote, shape), an unsupported judge verdict,
 * or a model request for a human. Style, video and number flags stay advisory — number_not_in_source only
 * warns, because the source may write a number as words ("two years" vs "2 years"). A reviewer can still
 * approve a blocked item through approveItemWithOverride, which records the reason.
 */
export const BLOCKING_FLAGS: readonly string[] = [
  "quote_not_found",
  "quote_too_short",
  "unknown_clause_ref",
  "judge_unsupported",
  "needs_exactly_one_correct_option",
  "checklist_needs_required_items",
  "order_steps_needs_two_steps",
  "timed_decision_needs_time_limit",
  "needs_human",
];

/** Whether an item with these flags may be approved and published: false when any flag is blocking. */
export function canPublishWithFlags(flags: readonly string[]): boolean {
  return !flags.some((flag) => BLOCKING_FLAGS.includes(flag));
}

/** Flags a human edit cannot recompute, so they survive it: a model request for a human, and a bad clause ref. */
const CARRIED_AFTER_EDIT: readonly string[] = ["needs_human", "unknown_clause_ref"];

/**
 * The flags of an edited item: the recomputed ones, plus the flags the edit cannot re-check (needs_human,
 * unknown_clause_ref) carried over from before, so editing a question never silently clears a block.
 */
export function flagsAfterEdit(previous: readonly string[], recomputed: readonly string[]): string[] {
  const carried = previous.filter((flag) => CARRIED_AFTER_EDIT.includes(flag));
  return [...new Set([...recomputed, ...carried])];
}

/** The items that the rule does not let a trainer approve and publish. */
export function blockedFromPublishing<T extends { flags: readonly string[] }>(
  items: readonly T[],
  rule: (flags: readonly string[]) => boolean = canPublishWithFlags,
): T[] {
  return items.filter((i) => !rule(i.flags));
}
