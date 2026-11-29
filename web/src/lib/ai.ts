import "server-only";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, generateText, Output } from "ai";
import type { z } from "zod";
import { createLimiter, type Limiter } from "@/lib/concurrency";
import { sql } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import type { LlmRole } from "@/lib/llm-endpoints";

const PROVIDER_NAME = "local";
const ATTEMPTS = 3;
/** Wait before retry n (1-based): BACKOFF_MS * 2^(n-1), so a hosted API's rate limit can clear. */
const BACKOFF_MS = 1000;

/**
 * Which queue a call waits in. `interactive`: a person is waiting on the page (readiness question,
 * re-checking an edited question). `background`: pipeline work (naming, generation, judges). Each lane
 * has its own LLM_CONCURRENCY slots, so a long regeneration never delays an interactive call.
 */
export type AiLane = "interactive" | "background";

/**
 * The document version a call was for, stored in `ai_calls` for cost and time per document.
 * `null` only for calls about no document (readiness text-to-SQL). Pass the version being processed,
 * not `doc.currentVersionId`: during a v2 upload that still points at v1.
 */
export type AiCallScope = { documentId: string; versionId: string } | { documentId: string; versionId: null } | null;

export type AiCallSpec<T> = {
  /** What the call is for, e.g. "generate.question"; stored in `ai_calls`. */
  purpose: string;
  lane: AiLane;
  /** Bumped whenever the prompt text changes, so metrics can be split by prompt version. */
  promptVersion: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** Required, so the compiler catches a caller that forgets it. */
  scope: AiCallScope;
  /**
   * Which endpoint answers: "generator" (LLM_*) or "judge" (LLM_JUDGE_*, the generator's when unset).
   * Every generation and judge call states it. Omitted only by readiness text-to-SQL, which is neither
   * and always uses the generator endpoint.
   */
  role?: LlmRole;
};

type Lanes = { limit: number; lanes: Record<AiLane, Limiter> };
const globalForAi = globalThis as unknown as { hlLlmLanes: Lanes | undefined };

/**
 * Process-wide caps on LLM requests in flight (LLM_CONCURRENCY per lane), shared by every caller of a
 * lane: 1 for a local server, which serves one request at a time anyway; a hosted API can take more,
 * up to its rate limit. Results never depend on the order calls run in (temperature 0, one call each).
 */
function llmSlot(limit: number, lane: AiLane): Limiter {
  if (globalForAi.hlLlmLanes?.limit !== limit) {
    globalForAi.hlLlmLanes = { limit, lanes: { interactive: createLimiter(limit), background: createLimiter(limit) } };
  }
  return globalForAi.hlLlmLanes.lanes[lane];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function model(role: LlmRole) {
  const env = serverEnv();
  const endpoint = role === "judge" ? env.judgeEndpoint : { baseUrl: env.llmBaseUrl, model: env.llmModel, apiKey: env.llmApiKey };
  const provider = createOpenAICompatible({
    name: PROVIDER_NAME,
    baseURL: endpoint.baseUrl,
    apiKey: endpoint.apiKey,
    supportsStructuredOutputs: true,
  });
  return {
    languageModel: provider.chatModel(endpoint.model),
    modelId: endpoint.model,
    reasoningEffort: env.llmReasoningEffort,
    concurrency: env.llmConcurrency,
  };
}

/**
 * One structured LLM call through the Vercel AI SDK (Gemma 4 on Ollama by default; any
 * OpenAI-compatible endpoint works). Validated against `schema`, logged to `ai_calls`,
 * retried with a warning on failure, and the last error is raised.
 */
export async function generateStructured<T>(spec: AiCallSpec<T>): Promise<T> {
  const { languageModel, modelId, reasoningEffort, concurrency } = model(spec.role ?? "generator");
  const slot = llmSlot(concurrency, spec.lane);
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      // Timed inside the slot: ai_calls.duration_ms is the model's time, not the wait for a free slot.
      const { result, durationMs } = await slot(async () => {
        const started = Date.now();
        const answer = await generateText({
          model: languageModel,
          system: spec.system,
          prompt: spec.prompt,
          temperature: 0,
          maxRetries: 0,
          output: Output.object({ schema: spec.schema }),
          providerOptions: { [PROVIDER_NAME]: { reasoningEffort } },
        });
        return { result: answer, durationMs: Date.now() - started };
      });
      await sql()`
        INSERT INTO ai_calls (purpose, model, prompt_version, input_tokens, output_tokens, duration_ms, document_id, version_id)
        VALUES (${spec.purpose}, ${modelId}, ${spec.promptVersion},
                ${result.usage.inputTokens ?? 0}, ${result.usage.outputTokens ?? 0}, ${durationMs},
                ${spec.scope?.documentId ?? null}, ${spec.scope?.versionId ?? null})`;
      return result.output;
    } catch (error) {
      lastError = error;
      console.warn("ai call failed, retrying", {
        purpose: spec.purpose,
        model: modelId,
        attempt,
        status: APICallError.isInstance(error) ? (error.statusCode ?? null) : null,
        error: error instanceof Error ? error.message : String(error),
      });
      // Waited outside the slot, so a backing-off call never holds a permit another call could use.
      if (attempt < ATTEMPTS) await sleep(BACKOFF_MS * 2 ** (attempt - 1));
    }
  }
  throw new Error(`AI call "${spec.purpose}" failed after ${ATTEMPTS} attempts (model ${modelId})`, {
    cause: lastError,
  });
}
