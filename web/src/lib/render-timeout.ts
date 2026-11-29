import type { MediaVisuals } from "@/lib/env";

/** Base budget of one `hlmedia render`: clips, overlays, narration and ffmpeg for a lesson. */
export const RENDER_BASE_MS = 20 * 60 * 1000;
/** One hosted video job's longest wait: VIDEO_MAX_POLLS × VIDEO_POLL_S in media/src/hlmedia/visuals.py. */
export const VIDEO_JOB_MAX_MS = 10 * 60 * 1000;

/**
 * How long web lets `hlmedia render` run before killing it. With HLMEDIA_VISUALS=video every shot may wait for a
 * hosted video job; the budget covers them one after another (the worst case of any HLMEDIA_API_CONCURRENCY),
 * so a slow but healthy render is never killed with paid jobs still running.
 */
export function renderTimeoutMs(visuals: MediaVisuals, shotCount: number): number {
  return RENDER_BASE_MS + (visuals === "video" ? shotCount * VIDEO_JOB_MAX_MS : 0);
}
