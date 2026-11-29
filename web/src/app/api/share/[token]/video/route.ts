import { SHARE_HEADERS } from "@/lib/share-headers";
import { sharedLessonVideoPath } from "@/lib/share-links";
import { videoFileResponse } from "@/lib/video-file";

/** The video of a shared lesson, for anyone holding a live link; the same 404 for every refused token. */
export async function GET(request: Request, ctx: RouteContext<"/api/share/[token]/video">): Promise<Response> {
  const { token } = await ctx.params;
  const videoPath = await sharedLessonVideoPath(token);
  if (videoPath === null) return new Response("Not found", { status: 404, headers: SHARE_HEADERS });
  return videoFileResponse(request, videoPath, SHARE_HEADERS);
}
