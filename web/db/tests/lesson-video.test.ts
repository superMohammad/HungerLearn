/**
 * Generated shots of a lesson video (migration 004, HLMEDIA_VISUALS): the column is additive and
 * re-runnable, old rows read as "none generated", the review page reads what was stored, and a v2
 * carry-over keeps the marks with the reused video.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { copyLessonVideo } from "@/lib/media";
import { getLessonVideo } from "@/lib/repo";
import { appEnv, runScript, testAdminUrl, withDatabase } from "./helpers";

const adminUrl = testAdminUrl();
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = withDatabase(adminUrl, dbName);
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
let db: postgres.Sql | undefined;
let appEnvSet = false;

function testDb(): postgres.Sql {
  if (db === undefined) throw new Error("test database not created (see the before hook)");
  return db;
}

function runMigrate(): void {
  const result = runScript("scripts/migrate.mts", [], { DATABASE_URL: testUrl });
  assert.equal(result.status, 0, `pnpm db:migrate failed:\n${result.stdout}\n${result.stderr}`);
}

const DOC = "courier-pickup-wait", VERSION = "v1";

/** One lesson item; returns its id. */
async function lessonItem(procedureKey: string): Promise<string> {
  const t = testDb();
  await t`INSERT INTO hl_documents (document_id, title, role, language, current_version_id)
          VALUES (${DOC}, 'انتظار الاستلام', 'courier', 'ar', ${VERSION}) ON CONFLICT DO NOTHING`;
  const [proc] = await t<{ id: string }[]>`
    INSERT INTO procedures (document_id, version_id, procedure_key, ordinal, title, steps, stable_ids)
    VALUES (${DOC}, ${VERSION}, ${procedureKey}, 1, 'تأخر التجهيز', '[]'::jsonb, '["CW-02"]'::jsonb) RETURNING id`;
  const [pkg] = await t<{ id: string }[]>`
    INSERT INTO training_packages (procedure_id, document_id, version_id, procedure_key, role, language, status, flags, resource_requests, ideas)
    VALUES (${proc.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'courier', 'ar', 'ok', '[]', '[]', '[]') RETURNING id`;
  const [item] = await t<{ id: string }[]>`
    INSERT INTO training_items (package_id, document_id, version_id, procedure_key, role, kind, ordinal, stable_id, quote, payload, status)
    VALUES (${pkg.id}, ${DOC}, ${VERSION}, ${procedureKey}, 'courier', 'lesson', 0, 'CW-02', 'q', '{}'::jsonb, 'draft') RETURNING id`;
  return item.id;
}

before(async () => {
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  db = postgres(testUrl, { max: 2, onnotice: () => undefined });
  Object.assign(process.env, appEnv(testUrl, "postgresql://unused@127.0.0.1:1/unused", 1));
  appEnvSet = true;
});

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

test("migration 004 runs twice, and a video stored before it reads as having no generated shots", async () => {
  runMigrate();
  const itemId = await lessonItem("before-004");
  await testDb()`ALTER TABLE lesson_videos DROP COLUMN generated_shots`;
  await testDb()`INSERT INTO lesson_videos (item_id, status, video_path) VALUES (${itemId}, 'ready', '/videos/old.mp4')`;
  runMigrate();
  runMigrate();
  const [column] = await testDb()<{ data_type: string; is_nullable: string; column_default: string }[]>`
    SELECT data_type, is_nullable, column_default FROM information_schema.columns
    WHERE table_name = 'lesson_videos' AND column_name = 'generated_shots'`;
  assert.deepEqual({ ...column }, { data_type: "ARRAY", is_nullable: "NO", column_default: "'{}'::integer[]" });
  assert.deepEqual((await getLessonVideo(itemId))?.generatedShots, []);
});

test("the stored generated shots reach the review page and survive a v2 carry-over", async () => {
  const from = await lessonItem("generated");
  const to = await lessonItem("generated-v2");
  // The same statement shape renderNow (src/lib/media.ts) uses for a finished render.
  await testDb()`INSERT INTO lesson_videos (item_id, status) VALUES (${from}, 'rendering')`;
  await sql()`UPDATE lesson_videos SET status = 'ready', video_path = '/videos/new.mp4', generated_shots = ${[0, 2]}::int[]
              WHERE item_id = ${from}`;
  assert.deepEqual((await getLessonVideo(from))?.generatedShots, [0, 2]);
  await copyLessonVideo(from, to);
  const copied = await getLessonVideo(to);
  assert.deepEqual({ status: copied?.status, videoPath: copied?.videoPath, generatedShots: copied?.generatedShots },
    { status: "ready", videoPath: "/videos/new.mp4", generatedShots: [0, 2] });
});
