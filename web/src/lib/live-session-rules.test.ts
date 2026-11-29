import assert from "node:assert/strict";
import { test } from "node:test";
import { allowJoinAttempt, buildBoard, JOIN_CODE_ALPHABET, joinCodeFrom, normalizeJoinCode, type BoardInput } from "./live-session-rules";

test("join codes use 6 characters without look-alikes, drawn without modulo bias", () => {
  assert.equal(JOIN_CODE_ALPHABET.length, 31);
  for (const ch of "01ILO") assert.ok(!JOIN_CODE_ALPHABET.includes(ch), `alphabet has look-alike ${ch}`);
  assert.equal(joinCodeFrom([0, 1, 2, 3, 4, 5]), "ABCDEF");
  assert.equal(joinCodeFrom([30, 30, 30, 30, 30, 30]), "999999");
  // Bytes from 248 up would bias the result (256 is not a multiple of 31), so they are skipped.
  assert.equal(joinCodeFrom([255, 0, 248, 1, 2, 3, 4, 5]), "ABCDEF");
  assert.equal(joinCodeFrom([255, 255, 0, 1]), null, "not enough usable bytes");
});

test("a typed join code is normalised: case, spaces and dashes don't matter; anything else is refused", () => {
  assert.equal(normalizeJoinCode(" abc-def "), "ABCDEF");
  assert.equal(normalizeJoinCode("AB CD EF"), "ABCDEF");
  assert.equal(normalizeJoinCode("ABCDE"), null);
  assert.equal(normalizeJoinCode("ABCDE0"), null, "0 is not in the alphabet");
  assert.equal(normalizeJoinCode("ABCDEFG"), null);
  assert.equal(normalizeJoinCode("أبجدهو"), null);
});

test("join attempts are limited to 5 per minute per account; older attempts fall out of the window", () => {
  let history: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const r = allowJoinAttempt(history, 1000 + i);
    assert.equal(r.allowed, true);
    history = r.history;
  }
  assert.equal(allowJoinAttempt(history, 2000).allowed, false, "the 6th attempt within a minute is refused");
  const later = allowJoinAttempt(history, 1000 + 60_000);
  assert.equal(later.allowed, true, "the first attempt has left the window");
  assert.equal(later.history.length, 5);
});

test("the board has one row per member and one cell per session procedure, in session order", () => {
  const input: BoardInput = {
    procedureKeys: ["p1", "p2"],
    members: [{ learnerId: "HL-2", name: { en: "Sara", ar: "سارة" } }, { learnerId: "HL-1", name: { en: "Fahad", ar: null } }],
    mastery: [{ learnerId: "HL-1", procedureKey: "p2", state: "mastered" }, { learnerId: "HL-2", procedureKey: "p1", state: "in_progress" }],
    confidentWrong: [{ learnerId: "HL-2", procedureKey: "p1", count: 2 }],
  };
  const board = buildBoard(input);
  assert.deepEqual(board.rows.map((r) => r.learnerId), ["HL-1", "HL-2"], "rows sorted by name");
  assert.deepEqual(board.rows[0].cells, [
    { procedureKey: "p1", state: "not_started", confidentWrong: 0 },
    { procedureKey: "p2", state: "mastered", confidentWrong: 0 },
  ]);
  assert.deepEqual(board.rows[1].cells[0], { procedureKey: "p1", state: "in_progress", confidentWrong: 2 });
  assert.equal(board.rows[0].mastered, 1);
  assert.deepEqual(board.totals, { members: 2, cells: 4, mastered: 1, confidentWrong: 2 });
});

test("an empty session has an empty board", () => {
  assert.deepEqual(buildBoard({ procedureKeys: ["p1"], members: [], mastery: [], confidentWrong: [] }), { rows: [], totals: { members: 0, cells: 0, mastered: 0, confidentWrong: 0 } });
});
