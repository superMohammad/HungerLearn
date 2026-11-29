/**
 * Pure endpoint selection for the two LLM roles (no I/O, no server-only): the generator answers from
 * LLM_*, the judge from LLM_JUDGE_*. env.ts resolves the judge endpoint once at startup so a bad
 * combination fails before any paid call.
 */

export type LlmRole = "generator" | "judge";
export type LlmEndpoint = { baseUrl: string; model: string; apiKey: string };
/** The optional LLM_JUDGE_* overrides; null means the variable is unset. */
export type JudgeOverrides = { model: string | null; baseUrl: string | null; apiKey: string | null };

/**
 * The judge's endpoint. With no LLM_JUDGE_MODEL the judge uses the generator's endpoint and model —
 * today's behaviour, where the generator judges itself, stated here explicitly rather than hidden.
 * LLM_JUDGE_MODEL alone judges with that model on the generator's endpoint and key; LLM_JUDGE_BASE_URL
 * and LLM_JUDGE_API_KEY override those parts. An override without a judge model is a configuration
 * error, never a silent fallback to the generator.
 */
export function resolveJudgeEndpoint(generator: LlmEndpoint, overrides: JudgeOverrides): LlmEndpoint {
  if (overrides.model === null) {
    if (overrides.baseUrl !== null) {
      throw new Error("LLM_JUDGE_BASE_URL is set but LLM_JUDGE_MODEL is not. Set LLM_JUDGE_MODEL to choose the judge model, or unset LLM_JUDGE_BASE_URL to judge with the generator's endpoint.");
    }
    if (overrides.apiKey !== null) {
      throw new Error("LLM_JUDGE_API_KEY is set but LLM_JUDGE_MODEL is not. Set LLM_JUDGE_MODEL to choose the judge model, or unset LLM_JUDGE_API_KEY.");
    }
    return generator;
  }
  return {
    model: overrides.model,
    baseUrl: overrides.baseUrl ?? generator.baseUrl,
    apiKey: overrides.apiKey ?? generator.apiKey,
  };
}
