/** Pure rules for a lesson video that cannot be made yet (no I/O). A waiting video is a setting, never an error. */
import type { MediaVisuals } from "@/lib/env";
import type { VideoWaitReason } from "@/lib/types";

export type VideoWait = { reason: VideoWaitReason; missingClips: string[] };

/**
 * Null when the video can be rendered now. With HLMEDIA_VISUALS=off, a library clip that is not filmed yet makes the
 * lesson wait for it (hlmedia would otherwise fail), and a lesson whose every shot is a plain slide waits too: it would
 * render as text on a blank background. With stand-in visuals on, hlmedia fills both, so nothing waits.
 */
export function videoWait(shotClipIds: readonly (string | null)[], missingClips: readonly string[], visuals: MediaVisuals): VideoWait | null {
  if (visuals !== "off") return null;
  if (missingClips.length > 0) return { reason: "clips_missing", missingClips: [...missingClips] };
  if (shotClipIds.length > 0 && shotClipIds.every((id) => id === null)) return { reason: "no_visuals", missingClips: [] };
  return null;
}
