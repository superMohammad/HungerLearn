import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveJudgeEndpoint, type LlmEndpoint } from "./llm-endpoints";

const GENERATOR: LlmEndpoint = { baseUrl: "http://localhost:11434/v1", model: "gemma4:latest", apiKey: "ollama" };
const NONE = { model: null, baseUrl: null, apiKey: null };

test("with no LLM_JUDGE_MODEL the judge uses the generator's endpoint and model (today's behaviour)", () => {
  assert.deepEqual(resolveJudgeEndpoint(GENERATOR, NONE), GENERATOR);
});

test("LLM_JUDGE_MODEL alone judges with that model on the generator's endpoint and key", () => {
  const judge = resolveJudgeEndpoint(GENERATOR, { model: "judge-model", baseUrl: null, apiKey: null });
  assert.deepEqual(judge, { baseUrl: GENERATOR.baseUrl, model: "judge-model", apiKey: GENERATOR.apiKey });
});

test("LLM_JUDGE_BASE_URL and LLM_JUDGE_API_KEY override the endpoint when a judge model is set", () => {
  const judge = resolveJudgeEndpoint(GENERATOR, { model: "judge-model", baseUrl: "https://judge.example/v1", apiKey: "sk-judge" });
  assert.deepEqual(judge, { baseUrl: "https://judge.example/v1", model: "judge-model", apiKey: "sk-judge" });
});

test("LLM_JUDGE_BASE_URL without LLM_JUDGE_MODEL is a configuration error, not a silent fallback", () => {
  assert.throws(
    () => resolveJudgeEndpoint(GENERATOR, { model: null, baseUrl: "https://judge.example/v1", apiKey: null }),
    /LLM_JUDGE_BASE_URL is set but LLM_JUDGE_MODEL is not/,
  );
});

test("LLM_JUDGE_API_KEY without LLM_JUDGE_MODEL is a configuration error", () => {
  assert.throws(
    () => resolveJudgeEndpoint(GENERATOR, { model: null, baseUrl: null, apiKey: "sk-judge" }),
    /LLM_JUDGE_API_KEY is set but LLM_JUDGE_MODEL is not/,
  );
});
