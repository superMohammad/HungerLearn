import assert from "node:assert/strict";
import { test } from "node:test";
import { createLimiter, parseConcurrency } from "./concurrency";

const tick = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test("createLimiter keeps at most `limit` tasks in flight and Promise.all keeps input order", async () => {
  const limit = createLimiter(3);
  let active = 0;
  let peak = 0;
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      limit(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await tick(5 * (5 - (i % 5)));
        active -= 1;
        return i * 10;
      }),
    ),
  );
  assert.deepEqual(results, Array.from({ length: 10 }, (_, i) => i * 10));
  assert.equal(peak, 3);
});

test("createLimiter(1) runs tasks one at a time in the order they were queued", async () => {
  const limit = createLimiter(1);
  const order: string[] = [];
  await Promise.all(
    ["a", "b", "c"].map((name, i) =>
      limit(async () => {
        order.push(`start ${name}`);
        await tick(3 - i);
        order.push(`end ${name}`);
      }),
    ),
  );
  assert.deepEqual(order, ["start a", "end a", "start b", "end b", "start c", "end c"]);
});

test("createLimiter frees the slot of a failed task and passes the error on", async () => {
  const limit = createLimiter(1);
  await assert.rejects(limit(async () => { throw new Error("boom"); }), /boom/);
  assert.equal(await limit(async () => "next"), "next");
});

test("parseConcurrency accepts a positive integer and names the variable otherwise", () => {
  assert.equal(parseConcurrency("8", "LLM_CONCURRENCY"), 8);
  for (const bad of ["0", "-1", "1.5", "eight", ""]) {
    assert.throws(() => parseConcurrency(bad, "LLM_CONCURRENCY"), /LLM_CONCURRENCY must be a positive integer/);
  }
});
