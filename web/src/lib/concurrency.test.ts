import assert from "node:assert/strict";
import { test } from "node:test";
import { createLanes, createLimiter, parseConcurrency, settleAll } from "./concurrency";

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

test("settleAll waits for every task and returns results in input order", async () => {
  const results = await settleAll([tick(5).then(() => "a"), Promise.resolve("b")], ["first", "second"], "judges");
  assert.deepEqual(results, ["a", "b"]);
});

test("settleAll lets the other tasks finish, then reports every failure by label", async () => {
  let slowFinished = false;
  const slow = tick(10).then(() => {
    slowFinished = true;
    return "ok";
  });
  await assert.rejects(
    settleAll([Promise.reject(new Error("timeout")), slow, Promise.reject(new Error("429"))], ["P1", "P2", "P3"], "procedure regeneration"),
    (e: unknown) =>
      e instanceof AggregateError &&
      e.errors.length === 2 &&
      /procedure regeneration failed for 2 of 3: P1: timeout; P3: 429/.test(e.message),
  );
  assert.equal(slowFinished, true);
});

test("settleAll needs one label per task", async () => {
  await assert.rejects(settleAll([Promise.resolve(1)], [], "judges"), /1 tasks but 0 labels/);
});

test("createLanes: an interactive task starts at once while the background lane is full", async () => {
  const lanes = createLanes(["interactive", "background"], 1);
  let release = (): void => {};
  const blocker = lanes.background(() => new Promise<void>((resolve) => { release = resolve; }));
  let queuedBackgroundRan = false;
  const queued = lanes.background(async () => { queuedBackgroundRan = true; });
  const interactive = await Promise.race([lanes.interactive(async () => "answered"), tick(50).then(() => "blocked")]);
  assert.equal(interactive, "answered");
  assert.equal(queuedBackgroundRan, false, "the background lane still holds its own queue");
  release();
  await Promise.all([blocker, queued]);
  assert.equal(queuedBackgroundRan, true);
});
