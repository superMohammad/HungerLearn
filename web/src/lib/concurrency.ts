/** Runs a task when a slot is free; resolves or rejects with the task's own result. */
export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

/**
 * A FIFO semaphore: at most `limit` tasks run at once, the rest wait in the order they were queued.
 * With `Promise.all` over limited tasks, results keep input order whatever finishes first.
 */
export function createLimiter(limit: number): Limiter {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`concurrency limit must be a positive integer, got ${limit}`);
  let active = 0;
  const waiting: (() => void)[] = [];
  // A finished task hands its slot straight to the next waiter, so a newcomer can never slip in between.
  const release = (): void => {
    const next = waiting.shift();
    if (next === undefined) active -= 1;
    else next();
  };
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < limit) active += 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      release();
    }
  };
}

/**
 * One independent limiter per lane, each `limit` wide: a lane that is full never delays another lane
 * (ai.ts: a long regeneration in "background" never queues an "interactive" readiness question).
 */
export function createLanes<L extends string>(lanes: readonly L[], limit: number): Record<L, Limiter> {
  return Object.fromEntries(lanes.map((lane) => [lane, createLimiter(limit)])) as Record<L, Limiter>;
}

/** Parses a concurrency setting such as LLM_CONCURRENCY; `name` is the variable, for the error. */
export function parseConcurrency(raw: string, name: string): number {
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer (1 for a local server), got "${raw}"`);
  return value;
}

/**
 * Like Promise.all, but waits for every task, so no task keeps writing after the caller has failed,
 * and reports every failure (not just the first) as one AggregateError naming each task by its label.
 */
export async function settleAll<T>(tasks: Promise<T>[], labels: string[], what: string): Promise<T[]> {
  if (labels.length !== tasks.length) throw new Error(`settleAll(${what}): ${tasks.length} tasks but ${labels.length} labels`);
  const settled = await Promise.allSettled(tasks);
  const failures = settled.flatMap((s, i) => (s.status === "rejected" ? [{ label: labels[i], reason: s.reason }] : []));
  if (failures.length > 0) {
    const detail = failures.map((f) => `${f.label}: ${f.reason instanceof Error ? f.reason.message : String(f.reason)}`).join("; ");
    throw new AggregateError(failures.map((f) => f.reason), `${what} failed for ${failures.length} of ${tasks.length}: ${detail}`);
  }
  return settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
}
