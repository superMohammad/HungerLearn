import assert from "node:assert/strict";
import { test } from "node:test";
import { parseItemEvent, type ItemEventRow } from "./item-events";

const ITEM = "00000000-0000-4000-8000-000000000001";
const ROW: ItemEventRow = {
  item_id: ITEM,
  actor: "trainer:demo",
  action: "approve",
  from_status: "draft",
  to_status: "approved",
  version_id: "v1",
  note: "",
  created_at: new Date("2026-01-01T00:00:00Z"),
};

test("parseItemEvent maps a valid row to a typed event and keeps the free-text actor", () => {
  const e = parseItemEvent(ROW);
  assert.equal(e.actor, "trainer:demo");
  assert.equal(e.action, "approve");
  assert.equal(e.fromStatus, "draft");
  assert.equal(e.toStatus, "approved");
  assert.equal(e.versionId, "v1");
  assert.equal(e.createdAt, ROW.created_at);
});

test("parseItemEvent accepts a null from_status (the first generated event)", () => {
  const e = parseItemEvent({ ...ROW, action: "generated", from_status: null });
  assert.equal(e.action, "generated");
  assert.equal(e.fromStatus, null);
});

test("parseItemEvent throws naming the item and the bad value for an unknown action", () => {
  assert.throws(
    () => parseItemEvent({ ...ROW, action: "bogus" }),
    (e: unknown) => e instanceof Error && e.message.includes(ITEM) && e.message.includes("bogus"),
  );
});

test("parseItemEvent throws naming the item and the bad value for an unknown status", () => {
  assert.throws(
    () => parseItemEvent({ ...ROW, to_status: "bogus" }),
    (e: unknown) => e instanceof Error && e.message.includes(ITEM) && e.message.includes("bogus"),
  );
});