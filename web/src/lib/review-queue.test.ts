import assert from "node:assert/strict";
import { test } from "node:test";
import { filterReviewQueue, isReviewFilter } from "./review-queue";
import type { ItemStatus, TrainingItem } from "./types";

function item(id: string, documentId: string, status: ItemStatus, flags: string[]): TrainingItem {
  return {
    id, packageId: "pkg", documentId, versionId: "v1", procedureKey: "p", role: "courier",
    ordinal: 0, stableId: "s", quote: "q", status, flags, judgeReason: "", updatedAt: new Date(0),
    kind: "lesson",
    payload: { title: "t", key_points: [{ text: "k", stable_id: "s", quote: "q" }], video: null },
  };
}

const ITEMS: TrainingItem[] = [
  item("a", "doc-1", "verified", ["quote_not_found"]),
  item("b", "doc-1", "verified", []),
  item("c", "doc-2", "draft", []),
  item("d", "doc-2", "approved", ["needs_human"]),
  item("e", "doc-1", "draft", ["judge_unsupported"]),
];

test("isReviewFilter accepts only the three tab values", () => {
  assert.ok(isReviewFilter("attention"));
  assert.ok(isReviewFilter("ready"));
  assert.ok(isReviewFilter("all"));
  assert.ok(!isReviewFilter(""));
  assert.ok(!isReviewFilter("published"));
});

test("attention keeps flagged items still awaiting a decision (draft or verified), not already-decided ones", () => {
  assert.deepEqual(filterReviewQueue(ITEMS, "attention", null).map((i) => i.id), ["a", "e"]);
});

test("ready keeps verified items with no flags", () => {
  assert.deepEqual(filterReviewQueue(ITEMS, "ready", null).map((i) => i.id), ["b"]);
});

test("all keeps every item in order", () => {
  assert.deepEqual(filterReviewQueue(ITEMS, "all", null).map((i) => i.id), ["a", "b", "c", "d", "e"]);
});

test("the document filter narrows the queue and combines with the tab", () => {
  assert.deepEqual(filterReviewQueue(ITEMS, "all", "doc-1").map((i) => i.id), ["a", "b", "e"]);
  assert.deepEqual(filterReviewQueue(ITEMS, "attention", "doc-2").map((i) => i.id), []);
  assert.deepEqual(filterReviewQueue(ITEMS, "ready", "doc-2").map((i) => i.id), []);
});