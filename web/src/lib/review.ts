import "server-only";
import type { TransactionSql } from "postgres";
import { sql } from "@/lib/db";
import { listClauses } from "@/lib/docproc";
import { verifyEditedQuestion } from "@/lib/generation";
import { runGeneration } from "@/lib/pipeline";
import { canPublishWithFlags, flagsAfterEdit } from "@/lib/publication-rules";
import { getDocument, getItem, getPackage, listPackageItems } from "@/lib/repo";
import type { ItemEventAction, ItemStatus, QuestionPayload, TrainingItem } from "@/lib/types";
import type { ReviewErrorKey } from "@/lib/user-messages";

const REVIEWABLE: ItemStatus[] = ["draft", "verified", "approved"];

/** Expected review failures return a dictionary key; only unexpected errors (DB, unknown ids) throw. */
export type ReviewOutcome = { ok: true } | { ok: false; key: ReviewErrorKey };
/** Approving a package approves its publishable items and reports how many blocked items it skipped. */
export type PackageReviewOutcome = { ok: true; approved: number; skipped: number } | { ok: false; key: ReviewErrorKey };
/** Publishing reports how many items went live and how many blocked approvals were held back. */
export type PublishOutcome = { published: number; heldBack: number };

const MIN_OVERRIDE_REASON = 10;

/**
 * One status change and its audit event, inside the caller's transaction. The UPDATE only fires while the
 * item still has the status we read (optimistic check); if another decision changed it first, nothing is
 * updated and we throw rather than logging an event against a stale status.
 */
async function transition(tx: TransactionSql<Record<string, never>>, item: TrainingItem, to: ItemStatus, actor: string, action: ItemEventAction, note: string): Promise<void> {
  const updated = await tx<{ id: string }[]>`
    UPDATE training_items SET status = ${to}, updated_at = now()
    WHERE id = ${item.id} AND status = ${item.status}
    RETURNING id`;
  if (updated.length === 0) throw new Error(`Item ${item.id} is no longer ${item.status}; its status changed, reload and try again`);
  await tx`
    INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
    VALUES (${item.id}, ${actor}, ${action}, ${item.status}, ${to}, ${item.versionId}, ${note})`;
}

export async function approveItem(itemId: string, actor: string): Promise<ReviewOutcome> {
  const item = await getItem(itemId);
  if (item.status !== "draft" && item.status !== "verified") return { ok: false, key: "status" };
  if (!canPublishWithFlags(item.flags)) return { ok: false, key: "flags" };
  await sql().begin(async (tx) => {
    await transition(tx, item, "approved", actor, "approve", item.flags.length > 0 ? `approved despite flags: ${item.flags.join(",")}` : "");
  });
  return { ok: true };
}

/**
 * Approves a blocked item that is still draft or verified, with a recorded reason (at least 10 characters).
 * An item that passed its checks is approved normally (notBlocked); an already-approved or retired item is a
 * status error. The flags and reason are stored on the approve_override event so the audit log shows the call.
 */
export async function approveItemWithOverride(itemId: string, actor: string, reason: string): Promise<ReviewOutcome> {
  const item = await getItem(itemId);
  if (item.status !== "draft" && item.status !== "verified") return { ok: false, key: "status" };
  if (canPublishWithFlags(item.flags)) return { ok: false, key: "notBlocked" };
  const trimmed = reason.trim();
  if (trimmed.length < MIN_OVERRIDE_REASON) return { ok: false, key: "overrideReason" };
  await sql().begin(async (tx) => {
    await transition(tx, item, "approved", actor, "approve_override", `flags: ${item.flags.join(",")} | reason: ${trimmed}`);
  });
  return { ok: true };
}

/** Approves the publishable items of a package and skips the blocked ones, reporting how many it skipped. */
export async function approvePackage(packageId: string, actor: string): Promise<PackageReviewOutcome> {
  const reviewable = (await listPackageItems(packageId)).filter((item) => item.status === "draft" || item.status === "verified");
  const publishable = reviewable.filter((item) => canPublishWithFlags(item.flags));
  await sql().begin(async (tx) => {
    for (const item of publishable) {
      await transition(tx, item, "approved", actor, "approve_package", item.flags.length > 0 ? `approved with advisory flags: ${item.flags.join(",")}` : "");
    }
  });
  return { ok: true, approved: publishable.length, skipped: reviewable.length - publishable.length };
}

/** Reject sends the package back to Stage 2: its items are rejected (atomically) and a new package is generated with the reason. */
export async function rejectPackage(packageId: string, actor: string, reason: string): Promise<void> {
  const pkg = await getPackage(packageId);
  const items = await listPackageItems(packageId);
  await sql().begin(async (tx) => {
    for (const item of items) {
      if (REVIEWABLE.includes(item.status)) await transition(tx, item, "rejected", actor, "reject", reason);
    }
  });
  await runGeneration(pkg.procedureId, reason === "" ? "rejected by the reviewer" : reason);
}

/** A human edit (prompt, feedback, option texts) is re-checked by the same gate before approval. */
export async function editQuestion(itemId: string, actor: string, edit: { prompt: string; feedback: string; optionTexts: string[] }): Promise<ReviewOutcome> {
  const item = await getItem(itemId);
  if (!REVIEWABLE.includes(item.status)) return { ok: false, key: "status" };
  if (item.kind === "lesson") return { ok: false, key: "lessonEdit" };
  if (edit.optionTexts.length !== item.payload.options.length) return { ok: false, key: "optionCount" };
  const payload: QuestionPayload = {
    ...item.payload,
    prompt: edit.prompt,
    feedback: edit.feedback,
    options: item.payload.options.map((o, i) => ({ ...o, text: edit.optionTexts[i] })),
  };
  const [doc, clauses] = await Promise.all([getDocument(item.documentId), listClauses(item.documentId, item.versionId)]);
  const clause = clauses.find((c) => c.stableId === item.stableId);
  if (clause === undefined) return { ok: false, key: "clauseMissing" };
  const verdict = await verifyEditedQuestion(doc, item.versionId, payload, item.quote, clause);
  // needs_human and unknown_clause_ref cannot be recomputed from the text, so the edit keeps them.
  const flags = flagsAfterEdit(item.flags, verdict.flags);
  await sql().begin(async (tx) => {
    await tx`
      UPDATE training_items SET payload = ${tx.json(payload)}, flags = ${tx.json(flags)}, judge_reason = ${verdict.judgeReason},
             updated_at = now()
      WHERE id = ${itemId}`;
    await transition(tx, item, flags.length === 0 ? "verified" : "draft", actor, "edit", flags.join(","));
  });
  return { ok: true };
}

/**
 * Publishes the approved items of a version that the rule still lets publish. An approved item whose flags
 * block publication is held back unless a reviewer recorded an approve_override for it. Learners only ever
 * see one package per procedure: when a procedure has approved items from more than one package (e.g. a
 * double-click on "Generate training", #39), only the newest package goes live and the older approved items
 * are retired, and a procedure that gets a newly published package has its previously published items retired
 * first (status outdated). Returns how many went live and how many blocked approvals were held back.
 */
export async function publishApproved(documentId: string, versionId: string, actor: string): Promise<PublishOutcome> {
  return sql().begin(async (tx) => {
    const approved = await tx<{ id: string; flags: string[]; procedure_key: string; package_id: string }[]>`
      SELECT id, flags, procedure_key, package_id FROM training_items
      WHERE document_id = ${documentId} AND version_id = ${versionId} AND status = 'approved'`;
    // The newest package of each procedure among those with approved or live items: an older package never
    // replaces a newer one, whatever order the reviewer approves them in.
    const newestRows = await tx<{ procedure_key: string; package_id: string }[]>`
      SELECT DISTINCT ON (k.procedure_key) k.procedure_key, k.id AS package_id
      FROM training_packages k
      WHERE k.document_id = ${documentId} AND k.version_id = ${versionId}
        AND EXISTS (SELECT 1 FROM training_items i WHERE i.package_id = k.id AND i.status IN ('approved', 'published'))
      ORDER BY k.procedure_key, k.created_at DESC, k.id DESC`;
    const newest = new Map(newestRows.map((r) => [r.procedure_key, r.package_id]));
    // A blocked approval is published only if a reviewer overrode it (an approve_override event exists).
    const blockedIds = approved.filter((i) => !canPublishWithFlags(i.flags)).map((i) => i.id);
    const overrideRows = blockedIds.length === 0 ? [] : await tx<{ id: string }[]>`
      SELECT i.id FROM training_items i
      WHERE i.id = ANY(${blockedIds})
        AND EXISTS (SELECT 1 FROM item_events e WHERE e.item_id = i.id AND e.action = 'approve_override')`;
    const overridden = new Set(overrideRows.map((r) => r.id));
    const passing = approved.filter((i) => canPublishWithFlags(i.flags) || overridden.has(i.id));
    const publishable = passing.filter((i) => newest.get(i.procedure_key) === i.package_id);
    // Every approved item of an older package is retired, held back by the gate or not, so it can't come back later.
    const superseded = approved.filter((i) => newest.get(i.procedure_key) !== i.package_id).map((i) => i.id);
    const newestIds = [...new Set(publishable.map((i) => i.package_id))];
    const publishableIds = publishable.map((i) => i.id);
    const procedures = [...new Set(publishable.map((i) => i.procedure_key))];
    const retired = procedures.length === 0 ? [] : await tx<{ id: string }[]>`
      UPDATE training_items SET status = 'outdated', updated_at = now()
      WHERE document_id = ${documentId} AND version_id = ${versionId} AND status = 'published'
        AND procedure_key = ANY(${procedures}) AND package_id <> ALL(${newestIds}::uuid[])
      RETURNING id`;
    for (const row of retired) {
      await tx`
        INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
        VALUES (${row.id}, ${actor}, 'retire', 'published', 'outdated', ${versionId}, 'replaced by a newly approved package')`;
    }
    const supersededRows = superseded.length === 0 ? [] : await tx<{ id: string }[]>`
      UPDATE training_items SET status = 'outdated', updated_at = now() WHERE id = ANY(${superseded}) RETURNING id`;
    for (const row of supersededRows) {
      await tx`
        INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
        VALUES (${row.id}, ${actor}, 'retire', 'approved', 'outdated', ${versionId}, 'a newer approved package of this procedure was published')`;
    }
    const published = publishableIds.length === 0 ? [] : await tx<{ id: string }[]>`
      UPDATE training_items SET status = 'published', updated_at = now()
      WHERE id = ANY(${publishableIds})
      RETURNING id`;
    for (const row of published) {
      await tx`
        INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
        VALUES (${row.id}, ${actor}, 'publish', 'approved', 'published', ${versionId}, '')`;
    }
    // Held back: approvals of the newest package that the gate still blocks (they stay approved).
    const heldBack = approved.filter((i) => newest.get(i.procedure_key) === i.package_id).length - publishable.length;
    return { published: published.length, heldBack };
  });
}