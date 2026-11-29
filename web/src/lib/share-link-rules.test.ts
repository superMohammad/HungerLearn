import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPrefix, isShareTokenShape, parseShareDays, shareTokenFrom, shareTokenHash } from "./share-link-rules";

test("a share token is 32 bytes in base64url: 43 URL-safe characters", () => {
  const token = shareTokenFrom(new Uint8Array(32).fill(255));
  assert.equal(token.length, 43);
  assert.ok(isShareTokenShape(token));
  assert.throws(() => shareTokenFrom(new Uint8Array(16)), /needs 32 random bytes, got 16/);
});

test("anything that is not token-shaped is refused before a lookup", () => {
  for (const bad of ["", "abc", `${"a".repeat(43)}=`, "a".repeat(44), `${"a".repeat(42)}/`, `${"a".repeat(42)}'`, `../${"a".repeat(40)}`]) {
    assert.equal(isShareTokenShape(bad), false, bad);
  }
});

test("the stored hash is the hex SHA-256 of the token, and only its prefix is shown", () => {
  const hash = shareTokenHash("abc");
  assert.equal(hash, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hashPrefix(hash), "ba7816bf");
});

test("only the offered lifetimes are accepted (the database caps links at 30 days)", () => {
  assert.equal(parseShareDays("1"), 1);
  assert.equal(parseShareDays("7"), 7);
  assert.equal(parseShareDays("30"), 30);
  for (const bad of ["0", "31", "365", "7.5", "", "-1", " 7"]) assert.equal(parseShareDays(bad), null, bad);
});
