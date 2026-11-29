/**
 * Generated shots of a lesson video (migration 004, HLMEDIA_VISUALS): the column is additive and
 * re-runnable, old rows read as "none generated", the review page reads what was stored, and a v2
 * carry-over keeps the marks with the reused video.
 * Run: TEST_DATABASE_URL=postgresql://<superuser>@host:port/<db> pnpm test:db
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { copyLessonVideo, queueLessonVideo } from "@/lib/media";
import { listInbox } from "@/lib/inbox";
import { getLessonVideo } from "@/lib/repo";
import type { HlDocument, LessonPayload, LessonVideo, Shot } from "@/lib/types";
import { appEnv, runScript, testAdminUrl, withDatabase } from "./helpers";

const adminUrl = testAdminUrl();
const dbName = `hl_test_${randomBytes(6).toString("hex")}`;
const testUrl = withDatabase(adminUrl, dbName);
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
let db: postgres.Sql | undefined;
let appEnvSet = false;
let fakeMediaDir: string | undefined;

/**
 * A stand-in for `hlmedia render`: MEDIA_BIN is node and MEDIA_DIR holds this file as "render", so web's real
 * renderNow runs it. It marks every second shot as generated, as hlmedia does for clips not filmed yet.
 */
const FAKE_RENDER = `const fs = require("node:fs");
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const spec = JSON.parse(fs.readFileSync(arg("--spec"), "utf8"));
const generated = spec.shots.flatMap((_, i) => (i % 2 === 1 ? [i] : []));
fs.writeFileSync(arg("--result"), JSON.stringify({ video: arg("--out-dir") + "/lesson.mp4", duration_s: 6, generated_shots: generated }));
`;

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
  fakeMediaDir = await mkdtemp(path.join(tmpdir(), "hl-fake-media-"));
  await mkdir(path.join(fakeMediaDir, "clips"));
  // One clip in the library that was never filmed (no file), so a lesson using it waits for it.
  await writeFile(path.join(fakeMediaDir, "clips", "library.json"), JSON.stringify({
    clips: [
      { clip_id: "pickup-counter", file: "pickup-counter.mp4", orientation: "portrait", seconds: 4, tags: ["courier"] },
      { clip_id: "branch-door", file: "branch-door.mp4", orientation: "portrait", seconds: 4, tags: ["courier"] },
    ],
  }));
  // A filmed clip: its file exists, so a lesson using it renders.
  await writeFile(path.join(fakeMediaDir, "clips", "branch-door.mp4"), "");
  await writeFile(path.join(fakeMediaDir, "render"), FAKE_RENDER);
  Object.assign(process.env, appEnv(testUrl, "postgresql://unused@127.0.0.1:1/unused", 1), {
    MEDIA_DIR: fakeMediaDir,
    MEDIA_BIN: process.execPath,
    MEDIA_OUT_DIR: path.join(fakeMediaDir, "out"),
  });
  appEnvSet = true;
});

after(async () => {
  const closing = await Promise.allSettled([
    appEnvSet ? sql().end() : Promise.resolve(),
    db?.end() ?? Promise.resolve(),
    fakeMediaDir === undefined ? Promise.resolve() : rm(fakeMediaDir, { recursive: true, force: true }),
  ]);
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

const shot = (n: number): Shot => ({
  seconds: 4, visual: `slide number ${n}`, on_screen_text: `نص ${n}`, narration: null, source: "C1", clip_id: null,
  must_show: [], must_not_show: [], stable_id: "CW-02", quote: "بلّغ مسؤول التوزيع",
});

/** Polls until the in-process render queue has finished this item. */
async function settledVideo(itemId: string): Promise<LessonVideo> {
  for (let i = 0; i < 100; i += 1) {
    const video = await getLessonVideo(itemId);
    if (video !== null && (video.status === "ready" || video.status === "failed" || video.status === "waiting")) return video;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`lesson video ${itemId} did not finish rendering within 10 s`);
}

test("renderNow stores the generated shots hlmedia reports; the review page reads them and a v2 carry-over keeps them", async () => {
  const from = await lessonItem("generated");
  const to = await lessonItem("generated-v2");
  const doc: HlDocument = { documentId: DOC, title: "انتظار الاستلام", role: "courier", partnerType: null, language: "ar", currentVersionId: VERSION };
  const lesson: LessonPayload = {
    title: "تأخر التجهيز",
    key_points: [{ text: "بلّغ", stable_id: "CW-02", quote: "بلّغ مسؤول التوزيع" }],
    video: { total_seconds: 12, structure: "steps", shots: [{ ...shot(0), clip_id: "branch-door" }, shot(1), shot(2)] },
  };
  await queueLessonVideo(from, doc, lesson);
  const rendered = await settledVideo(from);
  assert.equal(rendered.status, "ready", rendered.error);
  assert.deepEqual(rendered.generatedShots, [1]);
  await copyLessonVideo(from, to);
  const copied = await getLessonVideo(to);
  assert.deepEqual({ status: copied?.status, videoPath: copied?.videoPath, generatedShots: copied?.generatedShots },
    { status: "ready", videoPath: rendered.videoPath, generatedShots: [1] });
});

test("a clip not filmed yet makes the video wait (not fail); admins get one inbox message per document version", async () => {
  const t = testDb();
  const [boss] = await t<{ account_id: string }[]>`
    INSERT INTO accounts (email, password_hash, display_name, kind) VALUES ('boss@video.test', 'x', 'Boss', 'admin') RETURNING account_id`;
  const doc: HlDocument = { documentId: DOC, title: "انتظار الاستلام", role: "courier", partnerType: null, language: "ar", currentVersionId: VERSION };
  const needsClip: LessonPayload = {
    title: "تأخر التجهيز",
    key_points: [{ text: "بلّغ", stable_id: "CW-02", quote: "بلّغ مسؤول التوزيع" }],
    video: { total_seconds: 8, structure: "steps", shots: [{ ...shot(0), clip_id: "pickup-counter" }, shot(1)] },
  };
  const slidesOnly: LessonPayload = { ...needsClip, video: { total_seconds: 8, structure: "steps", shots: [shot(0), shot(1)] } };
  const a = await lessonItem("waits-clip");
  const b = await lessonItem("waits-visuals");
  await queueLessonVideo(a, doc, needsClip);
  await queueLessonVideo(b, doc, slidesOnly);
  const va = await settledVideo(a);
  const vb = await settledVideo(b);
  assert.deepEqual({ status: va.status, reason: va.waitReason, missing: va.missingClips, error: va.error },
    { status: "waiting", reason: "clips_missing", missing: ["pickup-counter.mp4"], error: "" });
  assert.deepEqual({ status: vb.status, reason: vb.waitReason, missing: vb.missingClips }, { status: "waiting", reason: "no_visuals", missing: [] });

  const inbox = await listInbox(boss.account_id);
  assert.equal(inbox.length, 1, "one message for the document version, however many lessons wait");
  assert.deepEqual(inbox[0].payload, { kind: "videos_waiting", documentId: DOC, versionId: VERSION });
  assert.equal(inbox[0].waitingVideos, 2);
});

test("migration 012 turns an old 'waiting for clips' failure into a waiting video with its clip list", async () => {
  const itemId = await lessonItem("old-clip-failure");
  await testDb()`INSERT INTO lesson_videos (item_id, status, error)
                 VALUES (${itemId}, 'failed', 'بانتظار المقاطع في media/clips (انظر CLIP-REQUESTS.md): a.mp4، b.mp4')`;
  runMigrate();
  const v = await getLessonVideo(itemId);
  assert.deepEqual({ status: v?.status, reason: v?.waitReason, missing: v?.missingClips, error: v?.error },
    { status: "waiting", reason: "clips_missing", missing: ["a.mp4", "b.mp4"], error: "" });
});

test("the database refuses a waiting video without a known reason, and a reason on any other status", async () => {
  for (const [status, reason] of [["waiting", null], ["failed", "clips_missing"], ["waiting", "someday"]] as const) {
    const itemId = await lessonItem(`bad-${status}-${reason ?? "none"}`);
    await assert.rejects(testDb()`INSERT INTO lesson_videos (item_id, status, wait_reason) VALUES (${itemId}, ${status}, ${reason})`,
      (e: unknown) => (e as { code?: string }).code === "23514", `${status} with ${reason ?? "no reason"}`);
  }
});

test("the admin message counts only live lessons: a rejected one that still waits is not counted", async () => {
  const t = testDb();
  const [boss] = await t<{ account_id: string }[]>`
    INSERT INTO accounts (email, password_hash, display_name, kind) VALUES ('boss2@video.test', 'x', 'Boss', 'admin') RETURNING account_id`;
  const live = await lessonItem("count-live");
  const dead = await lessonItem("count-dead");
  for (const id of [live, dead]) {
    await t`INSERT INTO lesson_videos (item_id, status, wait_reason) VALUES (${id}, 'waiting', 'no_visuals')`;
  }
  await t`UPDATE training_items SET status = 'rejected' WHERE id = ${dead}`;
  await t`INSERT INTO notifications (recipient_account_id, kind, payload)
          VALUES (${boss.account_id}, 'videos_waiting', ${t.json({ document_id: DOC, version_id: VERSION })})`;
  const [message] = await listInbox(boss.account_id);
  const waitingLive = await t<{ n: number }[]>`
    SELECT count(*)::int AS n FROM lesson_videos v JOIN training_items i ON i.id = v.item_id
    WHERE v.status = 'waiting' AND i.status NOT IN ('rejected', 'outdated') AND i.document_id = ${DOC}`;
  assert.equal(message.waitingVideos, waitingLive[0].n);
  assert.notEqual(message.firstWaitingItemId, dead);
});

test("the plan's rollback statement moves waiting videos back to failed without breaking a constraint", async () => {
  const itemId = await lessonItem("rollback-waiting");
  await testDb()`INSERT INTO lesson_videos (item_id, status, wait_reason, missing_clips) VALUES (${itemId}, 'waiting', 'clips_missing', ${["x.mp4"]}::text[])`;
  // Copied from docs/plans/2026-11-30-video-waiting.md (Risks and rollback).
  await testDb()`UPDATE lesson_videos SET status = 'failed', error = 'waiting: ' || array_to_string(missing_clips, ', '), wait_reason = NULL, missing_clips = '{}' WHERE status = 'waiting' AND item_id = ${itemId}`;
  const v = await getLessonVideo(itemId);
  assert.deepEqual({ status: v?.status, error: v?.error }, { status: "failed", error: "waiting: x.mp4" });
});
