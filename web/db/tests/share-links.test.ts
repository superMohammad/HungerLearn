/**
 * Lesson share links (W7 part 2, migration 008) against a fresh database: the threat-model rows of the design
 * note. Only published lessons can be shared; an unknown, malformed, expired or revoked token, or a lesson that
 * was retired later, opens nothing; only the token's hash is stored; the CHECK caps a link at 30 days.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { shareTokenHash } from "@/lib/share-link-rules";
import { createShareLink, listShareableLessons, openSharedLesson, revokeShareLink, sharedLessonVideoPath } from "@/lib/share-links";
import { appEnv, runScript, testAdminUrl, withDatabase } from "./helpers";

const adminUrl = testAdminUrl();
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = withDatabase(adminUrl, dbName);
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
let db: postgres.Sql | undefined;
let appEnvSet = false;
const items: Record<"lesson" | "draftLesson" | "exam", string> = { lesson: "", draftLesson: "", exam: "" };

function testDb(): postgres.Sql {
  if (db === undefined) throw new Error("test database not created (see the before hook)");
  return db;
}

const LESSON = {
  title: "الانتظار عند المطعم",
  key_points: [{ text: "انتظر عشر دقائق ثم أبلغ الدعم", stable_id: "c1", quote: "ينتظر المندوب عشر دقائق" }],
  video: null,
};

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  const migrate = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(migrate.status, 0, `pnpm db:migrate failed:\n${migrate.stdout}\n${migrate.stderr}`);
  Object.assign(process.env, appEnv(testUrl, "postgresql://unused@127.0.0.1:1/unused", 1));
  appEnvSet = true;
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id) VALUES ('courier-doc', 'انتظار الاستلام', 'courier', 'ar', 'v1')`;
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES ('courier-doc', 'v1', 'wait', 0, 'wait', '[]'::jsonb, '[]'::jsonb) RETURNING id`;
  const [pkg] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
    VALUES (${proc.id}, 'courier-doc', 'v1', 'wait', 'courier', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
  const insert = async (kind: string, status: string, payload: unknown): Promise<string> => {
    const [row] = await t<{ id: string }[]>`
      INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
      VALUES (${pkg.id}, 'courier-doc', 'v1', 'wait', 'courier', ${kind}, 0, 'c1', 'ينتظر المندوب عشر دقائق', ${t.json(payload as never)}, ${status})
      RETURNING id`;
    return row.id;
  };
  items.lesson = await insert("lesson", "published", LESSON);
  items.draftLesson = await insert("lesson", "approved", LESSON);
  items.exam = await insert("exam", "published", { prompt: "?" });
});

/** Always drops the test database, even when setup failed halfway. */
after(async () => {
  const closing = await Promise.allSettled([appEnvSet ? sql().end() : Promise.resolve(), db?.end() ?? Promise.resolve()]);
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
  const failed = closing.find((r) => r.status === "rejected");
  if (failed !== undefined) throw failed.reason;
});

test("a link opens its published lesson only, counts views, and stores only the token's hash", async () => {
  const link = await createShareLink({ itemId: items.lesson, days: 7, createdBy: "admin:t" });
  assert.ok(link !== null);
  const opened = await openSharedLesson(link.token);
  assert.equal(opened?.itemId, items.lesson);
  assert.equal(opened?.payload.title, LESSON.title);
  assert.equal(opened?.hasVideo, false);
  await openSharedLesson(link.token);
  const rows = await testDb()<{ token_hash: string; view_count: number; days: number }[]>`
    SELECT token_hash, view_count, round(extract(epoch FROM expires_at - created_at) / 86400)::int AS days FROM share_links`;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token_hash, shareTokenHash(link.token));
  assert.notEqual(rows[0].token_hash, link.token);
  assert.equal(rows[0].view_count, 2);
  assert.equal(rows[0].days, 7);
  const listed = (await listShareableLessons()).find((l) => l.itemId === items.lesson);
  assert.deepEqual(listed?.links.map((k) => [k.state, k.views]), [["active", 2]]);
  await testDb()`DELETE FROM share_links`;
});

test("only a published lesson can be shared: an approved lesson or a published question cannot", async () => {
  assert.equal(await createShareLink({ itemId: items.draftLesson, days: 7, createdBy: "admin:t" }), null);
  assert.equal(await createShareLink({ itemId: items.exam, days: 7, createdBy: "admin:t" }), null);
  const [n] = await testDb()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM share_links`;
  assert.equal(n.n, 0);
});

test("an unknown, malformed, expired or revoked token opens nothing, and its video neither", async () => {
  assert.equal(await openSharedLesson("a".repeat(43)), null, "unknown");
  assert.equal(await openSharedLesson("../etc/passwd"), null, "malformed");
  const expired = await createShareLink({ itemId: items.lesson, days: 1, createdBy: "admin:t" });
  assert.ok(expired !== null);
  await testDb()`UPDATE share_links SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE token_hash = ${expired.tokenHash}`;
  assert.equal(await openSharedLesson(expired.token), null, "expired");
  const revoked = await createShareLink({ itemId: items.lesson, days: 30, createdBy: "admin:t" });
  assert.ok(revoked !== null);
  await testDb()`INSERT INTO lesson_videos (item_id, status, video_path) VALUES (${items.lesson}, 'ready', '/media/out/x.mp4')`;
  assert.equal(await sharedLessonVideoPath(revoked.token), "/media/out/x.mp4");
  assert.equal(await revokeShareLink(revoked.tokenHash, "admin:t"), true);
  assert.equal(await revokeShareLink(revoked.tokenHash, "admin:t"), false, "revoking twice changes nothing");
  assert.equal(await openSharedLesson(revoked.token), null, "revoked");
  assert.equal(await sharedLessonVideoPath(revoked.token), null, "revoked video");
  await assert.rejects(() => revokeShareLink("not-a-hash", "admin:t"), /malformed token hash/);
  const [views] = await testDb()<{ n: number }[]>`SELECT COALESCE(SUM(view_count), 0)::int AS n FROM share_links`;
  assert.equal(views.n, 0, "refused opens count no views");
  await testDb()`DELETE FROM lesson_videos`;
  await testDb()`DELETE FROM share_links`;
});

test("a link stops working when its lesson is retired by a new version", async () => {
  const link = await createShareLink({ itemId: items.lesson, days: 7, createdBy: "admin:t" });
  assert.ok(link !== null);
  assert.notEqual(await openSharedLesson(link.token), null);
  await testDb()`UPDATE training_items SET status = 'outdated' WHERE id = ${items.lesson}`;
  assert.equal(await openSharedLesson(link.token), null);
  await testDb()`UPDATE training_items SET status = 'published' WHERE id = ${items.lesson}`;
  await testDb()`DELETE FROM share_links`;
});

test("the database refuses a link longer than 30 days or a malformed hash", async () => {
  await assert.rejects(
    () => testDb()`INSERT INTO share_links (token_hash, item_id, created_by, expires_at) VALUES (${"a".repeat(64)}, ${items.lesson}, 'admin:t', now() + interval '31 days')`,
    /share_links_check/,
  );
  await assert.rejects(
    () => testDb()`INSERT INTO share_links (token_hash, item_id, created_by, expires_at) VALUES ('plain-token', ${items.lesson}, 'admin:t', now() + interval '1 day')`,
    /share_links_token_hash_check/,
  );
});
