import "server-only";
import { sql } from "@/lib/db";
import { listClauses } from "@/lib/docproc";
import { verifyEditedQuestion } from "@/lib/generation";
import { generatePackageFor } from "@/lib/pipeline";
import { canPublishWithFlags } from "@/lib/publication-rules";
import { getDocument, getItem, getPackage, listPackageItems } from "@/lib/repo";
import type { ItemEventAction, ItemStatus, QuestionPayload, TrainingItem } from "@/lib/types";
import type { ReviewErrorKey } from "@/lib/user-messages";

const REVIEWABLE: ItemStatus[] = ["draft", "verified", "approved"];

/** Expected review failures return a dictionary key; only unexpected errors (DB, unknown ids) throw. */
export type ReviewOutcome = { ok: true } | { ok: false; key: ReviewErrorKey };
/** Approving a package approves its publishable items and reports how many blocked items it skipped. */
export type PackageReviewOutcome = { ok: true; approved: number; skipped: number } | { ok: false; key: ReviewErrorKey };

const MIN_OVERRIDE_REASON = 10;

async function transition(item: TrainingItem, to: ItemStatus, actor: string, action: ItemEventAction, note: string): Promise<void> {
  await sql()`UPDATE training_items SET status = ${to}, updated_at = now() WHERE id = ${item.id}`;
  await sql()`
    INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
    VALUES (${item.id}, ${actor}, ${action}, ${item.status}, ${to}, ${item.versionId}, ${note})`;
}

export async function approveItem(itemId: string, actor: string): Promise<ReviewOutcome> {
  const item = await getItem(itemId);
  if (item.status !== "draft" && item.status !== "verified") return { ok: false, key: "status" };
  if (!canPublishWithFlags(item.flags)) return { ok: false, key: "flags" };
  await transition(item, "approved", actor, "approve", item.flags.length > 0 ? `approved despite flags: ${item.flags.join(",")}` : "");
  return { ok: true };
}

/**
 * Approves a blocked item with a recorded reason (at least 10 characters). The reason and the item's flags
 * are stored on the approve_override event, so the audit log shows why a trainer published despite the gate.
 */
export async function approveItemWithOverride(itemId: string, actor: string, reason: string): Promise<ReviewOutcome> {
  const trimmed = reason.trim();
  if (trimmed.length < MIN_OVERRIDE_REASON) return { ok: false, key: "overrideReason" };
  const item = await getItem(itemId);
  if (!REVIEWABLE.includes(item.status)) return { ok: false, key: "status" };
  await transition(item, "approved", actor, "approve_override", `${trimmed} | flags: ${item.flags.join(",")}`);
  return { ok: true };
}

/** Approves the publishable items of a package and skips the blocked ones, reporting how many it skipped. */
export async function approvePackage(packageId: string, actor: string): Promise<PackageReviewOutcome> {
  const reviewable = (await listPackageItems(packageId)).filter((item) => item.status === "draft" || item.status === "verified");
  const publishable = reviewable.filter((item) => canPublishWithFlags(item.flags));
  for (const item of publishable) {
    await transition(item, "approved", actor, "approve_package", item.flags.length > 0 ? `approved with advisory flags: ${item.flags.join(",")}` : "");
  }
  return { ok: true, approved: publishable.length, skipped: reviewable.length - publishable.length };
}

/** Reject sends the package back to Stage 2: its items are rejected and a new package is generated with the reason. */
export async function rejectPackage(packageId: string, actor: string, reason: string): Promise<void> {
  const pkg = await getPackage(packageId);
  for (const item of await listPackageItems(packageId)) {
    if (REVIEWABLE.includes(item.status)) await transition(item, "rejected", actor, "reject", reason);
  }
  await generatePackageFor(pkg.procedureId, reason === "" ? "rejected by the reviewer" : reason);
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
  await sql()`
    UPDATE training_items SET payload = ${sql().json(payload)}, flags = ${sql().json(verdict.flags)}, judge_reason = ${verdict.judgeReason},
           updated_at = now()
    WHERE id = ${itemId}`;
  await transition(item, verdict.flags.length === 0 ? "verified" : "draft", actor, "edit", verdict.flags.join(","));
  return { ok: true };
}

/** Publishes every approved item of a document version. Learners only ever see published items. */
/**
 * Publishes every approved item of a version. A procedure that gets a newly approved package has its
 * previously published items retired first (status outdated), so learners only ever see one package.
 */
export async function publishApproved(documentId: string, versionId: string, actor: string): Promise<number> {
  const retired = await sql()<{ id: string }[]>`
    UPDATE training_items SET status = 'outdated', updated_at = now()
    WHERE document_id = ${documentId} AND version_id = ${versionId} AND status = 'published'
      AND procedure_key IN (SELECT procedure_key FROM training_items
                            WHERE document_id = ${documentId} AND version_id = ${versionId} AND status = 'approved')
    RETURNING id`;
  for (const row of retired) {
    await sql()`
      INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
      VALUES (${row.id}, ${actor}, 'retire', 'published', 'outdated', ${versionId}, 'replaced by a newly approved package')`;
  }
  const rows = await sql()<{ id: string }[]>`
    UPDATE training_items SET status = 'published', updated_at = now()
    WHERE document_id = ${documentId} AND version_id = ${versionId} AND status = 'approved'
    RETURNING id`;
  for (const row of rows) {
    await sql()`
      INSERT INTO item_events (item_id, actor, action, from_status, to_status, version_id, note)
      VALUES (${row.id}, ${actor}, 'publish', 'approved', 'published', ${versionId}, '')`;
  }
  return rows.length;
}
