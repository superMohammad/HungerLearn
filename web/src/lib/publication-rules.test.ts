import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCKING_FLAGS, blockedFromPublishing, canPublishWithFlags, flagsAfterEdit, initialItemState } from "./publication-rules";

test("a generated item with no flags is verified; any flag makes it a draft", () => {
  assert.deepEqual(initialItemState("ok", []), { flags: [], status: "verified" });
  assert.deepEqual(initialItemState("ok", ["quote_not_found"]), { flags: ["quote_not_found"], status: "draft" });
});

test("a needs_human package adds the needs_human flag to every item, once", () => {
  assert.deepEqual(initialItemState("needs_human", []), { flags: ["needs_human"], status: "draft" });
  assert.deepEqual(initialItemState("needs_human", ["needs_human", "judge_unsupported"]), {
    flags: ["needs_human", "judge_unsupported"],
    status: "draft",
  });
});

test("an item with no flags is publishable; every blocking flag refuses publication on its own", () => {
  assert.equal(canPublishWithFlags([]), true);
  for (const flag of BLOCKING_FLAGS) {
    assert.equal(canPublishWithFlags([flag]), false, flag);
    assert.equal(canPublishWithFlags(["missing_misconception", flag]), false, `${flag} alongside an advisory flag`);
  }
});

test("style, video and number flags stay advisory: they warn the trainer but do not block publication", () => {
  const advisory = ["missing_misconception", "exam_format_repeats_practice", "unknown_clip", "on_screen_text_too_long", "video_shot_count", "no_video", "number_not_in_source"];
  assert.equal(canPublishWithFlags(advisory), true);
  assert.equal(canPublishWithFlags(["number_not_in_source"]), true, "a number written as words in the source must not block");
  assert.equal(canPublishWithFlags(["quote_too_short"]), false, "quote_too_short stays blocking");
  assert.equal(canPublishWithFlags(["quote_not_found", "judge_unsupported"]), false);
});

test("blockedFromPublishing lists every item the rule rejects, so approving a package skips them openly", () => {
  const items = [
    { id: "a", flags: [] },
    { id: "b", flags: ["quote_not_found"] },
    { id: "c", flags: ["judge_unsupported", "quote_not_found"] },
    { id: "d", flags: ["missing_misconception"] },
  ];
  assert.deepEqual(blockedFromPublishing(items).map((i) => i.id), ["b", "c"]);
  const strict = (flags: readonly string[]): boolean => !flags.includes("quote_not_found");
  assert.deepEqual(blockedFromPublishing(items, strict).map((i) => i.id), ["b", "c"]);
});

test("an edit keeps needs_human and unknown_clause_ref, which it cannot recompute", () => {
  assert.deepEqual(flagsAfterEdit(["needs_human"], []), ["needs_human"], "an edit keeps needs_human");
  assert.deepEqual(flagsAfterEdit(["needs_human", "unknown_clause_ref"], ["quote_too_short"]), ["quote_too_short", "needs_human", "unknown_clause_ref"]);
  assert.deepEqual(flagsAfterEdit(["quote_not_found"], []), [], "a recomputable flag is dropped when the edit clears it");
  assert.deepEqual(flagsAfterEdit([], ["number_not_in_source"]), ["number_not_in_source"]);
  assert.deepEqual(flagsAfterEdit(["needs_human"], ["needs_human"]), ["needs_human"], "no duplicate when both carry it");
});
