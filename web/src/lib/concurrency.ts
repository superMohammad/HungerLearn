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

/** Parses a concurrency setting such as LLM_CONCURRENCY; `name` is the variable, for the error. */
export function parseConcurrency(raw: string, name: string): number {
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer (1 for a local server), got "${raw}"`);
  return value;
}
