import assert from "node:assert/strict";
import { test } from "node:test";
import { pipelineStage, type StageJob } from "./pipeline-stage";

const done = (step: string): StageJob => ({ step, status: "done" });
const running = (step: string): StageJob => ({ step, status: "running" });
const failed = (step: string): StageJob => ({ step, status: "failed" });

test("pipelineStage stays on Read until the document is understood or procedures exist", () => {
  assert.equal(pipelineStage([], 0, 0, 0), 0);
  assert.equal(pipelineStage([running("queued")], 0, 0, 0), 0);
  assert.equal(pipelineStage([failed("understand")], 0, 0, 0), 0);
});

test("pipelineStage moves to Procedures once Read is done but no procedures exist yet", () => {
  assert.equal(pipelineStage([done("understand")], 0, 0, 0), 1);
  assert.equal(pipelineStage([done("procedures")], 0, 0, 0), 1);
  assert.equal(pipelineStage([done("understand"), running("procedures")], 0, 0, 0), 1);
});

test("pipelineStage moves to Training while some procedure still has no package", () => {
  assert.equal(pipelineStage([], 3, 0, 0), 2);
  assert.equal(pipelineStage([], 3, 1, 0), 2);
  assert.equal(pipelineStage([], 3, 2, 5), 2);
});

test("pipelineStage moves to Review when every procedure has a package and items await a decision", () => {
  assert.equal(pipelineStage([], 3, 3, 2), 3);
});

test("pipelineStage is Done when nothing is waiting for review", () => {
  assert.equal(pipelineStage([], 3, 3, 0), 4);
  assert.equal(pipelineStage([], 2, 3, 0), 4);
});