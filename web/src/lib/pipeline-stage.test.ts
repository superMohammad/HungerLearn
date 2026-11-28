import assert from "node:assert/strict";
import { test } from "node:test";
import { pipelineStage, type StageJob } from "./pipeline-stage";

const done = (step: string, versionId: string): StageJob => ({ versionId, step, status: "done" });
const running = (step: string, versionId: string): StageJob => ({ versionId, step, status: "running" });
const failed = (step: string, versionId: string): StageJob => ({ versionId, step, status: "failed" });

test("pipelineStage stays on Read until the document is understood or procedures exist", () => {
  assert.equal(pipelineStage([], "v1", 0, 0, 0), 0);
  assert.equal(pipelineStage([running("queued", "v1")], "v1", 0, 0, 0), 0);
  assert.equal(pipelineStage([failed("understand", "v1")], "v1", 0, 0, 0), 0);
});

test("pipelineStage moves to Procedures once Read is done but no procedures exist yet", () => {
  assert.equal(pipelineStage([done("understand", "v1")], "v1", 0, 0, 0), 1);
  assert.equal(pipelineStage([done("procedures", "v1")], "v1", 0, 0, 0), 1);
  assert.equal(pipelineStage([done("understand", "v1"), running("procedures", "v1")], "v1", 0, 0, 0), 1);
});

test("pipelineStage moves to Training while some procedure still has no package", () => {
  assert.equal(pipelineStage([], "v1", 3, 0, 0), 2);
  assert.equal(pipelineStage([], "v1", 3, 1, 0), 2);
  assert.equal(pipelineStage([], "v1", 3, 2, 5), 2);
});

test("pipelineStage moves to Review when every procedure has a package and items await a decision", () => {
  assert.equal(pipelineStage([], "v1", 3, 3, 2), 3);
});

test("pipelineStage is Done when nothing is waiting for review", () => {
  assert.equal(pipelineStage([], "v1", 3, 3, 0), 4);
  assert.equal(pipelineStage([], "v1", 2, 3, 0), 4);
});

test("pipelineStage ignores jobs from other versions", () => {
  // A finished read on v1 must not advance v2, which has no procedures of its own yet.
  assert.equal(pipelineStage([done("understand", "v1")], "v2", 0, 0, 0), 0);
  assert.equal(pipelineStage([done("understand", "v1"), done("procedures", "v1")], "v2", 0, 0, 0), 0);
  assert.equal(pipelineStage([done("understand", "v1"), running("understand", "v2")], "v2", 0, 0, 0), 0);
  assert.equal(pipelineStage([done("understand", "v2")], "v2", 0, 0, 0), 1);
});