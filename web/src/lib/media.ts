import "server-only";
import { execFile } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { sql } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { loadClipLibrary } from "@/lib/generation";
import { notifyAdminsVideosWaiting } from "@/lib/inbox";
import { renderTimeoutMs } from "@/lib/render-timeout";
import { videoWait } from "@/lib/video-waiting";
import type { HlDocument, LessonPayload } from "@/lib/types";

const run = promisify(execFile);

/** Input contract of `hlmedia render` (see media/src/hlmedia/spec.py). */
type RenderSpec = {
  orientation: "portrait" | "landscape";
  language: "ar" | "en";
  brand_logo: string;
  shots: {
    seconds: number;
    clip_file: string | null;
    on_screen_text: string;
    narration: string | null;
    visual: string;
    clip_tags: string[];
    must_not_show: string[];
  }[];
};

const RenderResultSchema = z.object({ video: z.string(), duration_s: z.number(), generated_shots: z.array(z.number().int().min(0)) });

const globalForMedia = globalThis as unknown as { hlMediaQueue: Promise<void> | undefined };

/** One machine: renders are chained on a process-wide queue. */
function enqueue(task: () => Promise<void>): void {
  const previous = globalForMedia.hlMediaQueue ?? Promise.resolve();
  globalForMedia.hlMediaQueue = previous.then(task, task);
}

/** Courier videos are vertical (phone); partner videos are horizontal (tablet). */
async function buildSpec(doc: HlDocument, lesson: LessonPayload, logo: string): Promise<RenderSpec> {
  if (lesson.video === null) throw new Error(`Lesson "${lesson.title}" has no video plan`);
  const library = new Map((await loadClipLibrary(doc.role)).map((c) => [c.clip_id, c]));
  return {
    orientation: doc.role === "courier" ? "portrait" : "landscape",
    language: doc.language,
    brand_logo: logo,
    shots: lesson.video.shots.map((s) => {
      const clip = s.clip_id === null ? undefined : library.get(s.clip_id);
      return {
        seconds: s.seconds,
        clip_file: clip?.file ?? null,
        on_screen_text: s.on_screen_text,
        narration: doc.language === "ar" ? s.narration : null,
        visual: s.visual,
        clip_tags: clip?.tags ?? [],
        must_not_show: s.must_not_show,
      };
    }),
  };
}

/** Library clip files this lesson needs that are not in media/clips yet. */
async function missingClips(lesson: LessonPayload, doc: HlDocument): Promise<string[]> {
  const library = new Map((await loadClipLibrary(doc.role)).map((c) => [c.clip_id, c.file]));
  const files = (lesson.video?.shots ?? []).flatMap((s) => (s.clip_id === null ? [] : [library.get(s.clip_id) ?? s.clip_id]));
  const present = await Promise.all(files.map((f) => access(f).then(() => true, () => false)));
  return files.filter((_, i) => !present[i]).map((f) => path.basename(f));
}

async function renderNow(itemId: string, doc: HlDocument, lesson: LessonPayload): Promise<void> {
  if (!(await renderOrWait(itemId, doc, lesson))) return;
  // Outside the render's error handling: a failed message never turns a waiting video into a failed one. Logged, not
  // rethrown: this runs on the in-process render queue, where a rejection would be unhandled and stop the server.
  try {
    await notifyAdminsVideosWaiting(itemId);
  } catch (error) {
    console.error("admin inbox message for a waiting video failed", { itemId, documentId: doc.documentId, error: error instanceof Error ? error.message : String(error) });
  }
}

/** Renders the video, or records why it has to wait; true when it waits. A render error is stored as failed. */
async function renderOrWait(itemId: string, doc: HlDocument, lesson: LessonPayload): Promise<boolean> {
  const env = serverEnv();
  const workDir = path.join(env.mediaOutDir, itemId);
  try {
    await mkdir(workDir, { recursive: true });
    // With HLMEDIA_VISUALS on, hlmedia fills a missing clip with a generated shot instead (videoWait returns null).
    const missing = env.mediaVisuals === "off" ? await missingClips(lesson, doc) : [];
    const wait = videoWait((lesson.video?.shots ?? []).map((s) => s.clip_id), missing, env.mediaVisuals);
    if (wait !== null) {
      await sql()`
        UPDATE lesson_videos SET status = 'waiting', wait_reason = ${wait.reason}, missing_clips = ${wait.missingClips}::text[],
               error = '', updated_at = now()
        WHERE item_id = ${itemId}`;
      return true;
    }
    const specPath = path.join(workDir, "spec.json");
    const resultPath = path.join(workDir, "result.json");
    const spec = await buildSpec(doc, lesson, path.join(env.mediaDir, "assets", "hungerlearn-logo.png"));
    await writeFile(specPath, JSON.stringify(spec), "utf8");
    await sql()`UPDATE lesson_videos SET status = 'rendering', updated_at = now() WHERE item_id = ${itemId}`;
    const cacheDir = path.join(env.mediaOutDir, "generated");
    await run(env.mediaBin, ["render", "--spec", specPath, "--out-dir", workDir, "--cache-dir", cacheDir, "--result", resultPath], {
      cwd: env.mediaDir,
      timeout: renderTimeoutMs(env.mediaVisuals, spec.shots.length),
      maxBuffer: 16 * 1024 * 1024,
    });
    const result = RenderResultSchema.parse(JSON.parse(await readFile(resultPath, "utf8")));
    await sql()`
      UPDATE lesson_videos SET status = 'ready', video_path = ${result.video}, error = '', generated_shots = ${result.generated_shots}::int[],
             wait_reason = NULL, missing_clips = '{}', updated_at = now()
      WHERE item_id = ${itemId}`;
    return false;
  } catch (error) {
    const stderr = typeof error === "object" && error !== null && "stderr" in error ? String(error.stderr) : "";
    const message = `${error instanceof Error ? error.message : String(error)} ${stderr.slice(-1200)}`;
    console.error("lesson video render failed", { itemId, documentId: doc.documentId, error: message });
    await sql()`UPDATE lesson_videos SET status = 'failed', error = ${message}, wait_reason = NULL, missing_clips = '{}', updated_at = now() WHERE item_id = ${itemId}`;
    return false;
  }
}

/**
 * Lesson video, made once per lesson and reused by every learner: human-made library clips
 * (media/clips) or branded slides, optional hosted narration (HLMEDIA_TTS, silent by default),
 * the HungerLearn logo top-right and the on-screen text on top. With HLMEDIA_VISUALS on, a clip
 * not filmed yet becomes a generated shot, marked for review.
 */
export async function queueLessonVideo(itemId: string, doc: HlDocument, lesson: LessonPayload): Promise<void> {
  if (lesson.video === null) return;
  await sql()`
    INSERT INTO lesson_videos (item_id, status) VALUES (${itemId}, 'queued')
    ON CONFLICT (item_id) DO UPDATE SET status = 'queued', error = '', generated_shots = '{}', wait_reason = NULL, missing_clips = '{}', updated_at = now()`;
  enqueue(() => renderNow(itemId, doc, lesson));
}

/**
 * Reuses an existing video for a lesson carried over unchanged to a new version. A video still waiting stays waiting
 * on the new version, and the admins get that version's message too.
 */
export async function copyLessonVideo(fromItemId: string, toItemId: string): Promise<void> {
  const copied = await sql()<{ status: string }[]>`
    INSERT INTO lesson_videos (item_id, status, video_path, error, generated_shots, wait_reason, missing_clips)
    SELECT ${toItemId}, status, video_path, error, generated_shots, wait_reason, missing_clips FROM lesson_videos WHERE item_id = ${fromItemId}
    ON CONFLICT (item_id) DO NOTHING
    RETURNING status`;
  if (copied.some((c) => c.status === "waiting")) await notifyAdminsVideosWaiting(toItemId);
}
