import "server-only";
import { parseConcurrency } from "@/lib/concurrency";
import { resolveJudgeEndpoint, type LlmEndpoint } from "@/lib/llm-endpoints";
import { parseLlmPrices, requireModelPrice, type LlmPrices } from "@/lib/prices";

const MEDIA_VISUALS = ["off", "image", "video"] as const;
export type MediaVisuals = (typeof MEDIA_VISUALS)[number];

function mediaVisuals(raw: string): MediaVisuals {
  const value = MEDIA_VISUALS.find((v) => v === raw);
  if (value === undefined) throw new Error(`HLMEDIA_VISUALS must be one of ${MEDIA_VISUALS.join(" | ")}, got "${raw}"`);
  return value;
}

/** Typed server configuration. Every value is required; a missing one fails loudly at first use. */
export type ServerEnv = {
  databaseUrl: string;
  readonlyDatabaseUrl: string;
  llmBaseUrl: string;
  llmModel: string;
  llmApiKey: string;
  /** Sent as `reasoning_effort`: "high" turns Gemma 4 thinking on, "none" turns it off. */
  llmReasoningEffort: string;
  /** LLM_PRICES_USD_PER_MTOK: USD per million input/output tokens per model; must include llmModel and the judge model when it differs. */
  llmPrices: LlmPrices;
  /** LLM_CONCURRENCY: LLM requests in flight per lane (interactive and background, so up to 2× in all); 1 for a local server, more for a hosted API. */
  llmConcurrency: number;
  /** The judge's endpoint (LLM_JUDGE_*); equals the generator's when LLM_JUDGE_MODEL is unset. */
  judgeEndpoint: LlmEndpoint;
  docprocDir: string;
  docprocBin: string;
  mediaDir: string;
  mediaBin: string;
  mediaOutDir: string;
  /** HLMEDIA_VISUALS: off (default, human clips only) | image | video. Read by hlmedia too; web needs it to
   *  know whether a missing library clip blocks the render or becomes a generated shot. */
  mediaVisuals: MediaVisuals;
  uploadDir: string;
  /** hunger-learn-training-generator-prompt.md: the Stage 2 system prompt, used verbatim. */
  trainingPromptPath: string;
};

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`Missing environment variable ${name}. Copy web/.env.example to web/.env.local and fill it in.`);
  }
  return value;
}

/** An optional variable; unset or empty is null (the judge overrides default to the generator). */
function optional(name: string): string | null {
  const value = process.env[name];
  return value === undefined || value === "" ? null : value;
}

export function serverEnv(): ServerEnv {
  const llmModel = required("LLM_MODEL");
  const llmBaseUrl = required("LLM_BASE_URL");
  const llmApiKey = required("LLM_API_KEY");
  const llmPrices = parseLlmPrices(required("LLM_PRICES_USD_PER_MTOK"), llmModel);
  const judgeEndpoint = resolveJudgeEndpoint(
    { baseUrl: llmBaseUrl, model: llmModel, apiKey: llmApiKey },
    { model: optional("LLM_JUDGE_MODEL"), baseUrl: optional("LLM_JUDGE_BASE_URL"), apiKey: optional("LLM_JUDGE_API_KEY") },
  );
  if (judgeEndpoint.model !== llmModel) requireModelPrice(llmPrices, judgeEndpoint.model, "LLM_JUDGE_MODEL");
  return {
    databaseUrl: required("DATABASE_URL"),
    readonlyDatabaseUrl: required("READONLY_DATABASE_URL"),
    llmBaseUrl,
    llmModel,
    llmApiKey,
    llmReasoningEffort: required("LLM_REASONING_EFFORT"),
    llmPrices,
    llmConcurrency: parseConcurrency(required("LLM_CONCURRENCY"), "LLM_CONCURRENCY"),
    judgeEndpoint,
    docprocDir: required("DOCPROC_DIR"),
    docprocBin: required("DOCPROC_BIN"),
    mediaDir: required("MEDIA_DIR"),
    mediaBin: required("MEDIA_BIN"),
    mediaOutDir: required("MEDIA_OUT_DIR"),
    mediaVisuals: mediaVisuals(required("HLMEDIA_VISUALS")),
    uploadDir: required("UPLOAD_DIR"),
    trainingPromptPath: required("TRAINING_PROMPT_PATH"),
  };
}
