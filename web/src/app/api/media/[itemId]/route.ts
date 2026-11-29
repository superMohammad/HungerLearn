import { getItem, getLessonVideo } from "@/lib/repo";
import { getSession } from "@/lib/session";
import { videoFileResponse } from "@/lib/video-file";

/** Streams a lesson's MP4 with HTTP Range support. Learners only get published lessons. */
export async function GET(request: Request, ctx: RouteContext<"/api/media/[itemId]">): Promise<Response> {
  const { itemId } = await ctx.params;
  const session = await getSession();
  if (session === null) return new Response("Sign in first", { status: 401 });
  const [item, video] = await Promise.all([getItem(itemId), getLessonVideo(itemId)]);
  if (session.kind === "learner" && item.status !== "published") return new Response("Not published", { status: 403 });
  if (video === null || video.status !== "ready" || video.videoPath === null) return new Response("Video not ready", { status: 404 });
  return videoFileResponse(request, video.videoPath, {});
}
