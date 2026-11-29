import "server-only";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { serverEnv } from "@/lib/env";

/**
 * Streams a rendered lesson MP4 with HTTP Range support. Refuses any file outside MEDIA_OUT_DIR, so a bad
 * video_path row can never serve another file. `extraHeaders` go on every response (the share route adds
 * its no-store and no-referrer headers).
 */
export async function videoFileResponse(request: Request, videoPath: string, extraHeaders: Record<string, string>): Promise<Response> {
  const file = path.resolve(videoPath);
  if (!file.startsWith(path.resolve(serverEnv().mediaOutDir) + path.sep)) {
    throw new Error(`Refusing to serve ${file}: outside MEDIA_OUT_DIR`);
  }
  const { size } = await stat(file);
  const range = request.headers.get("range");
  const match = range === null ? null : /^bytes=(\d*)-(\d*)$/.exec(range);
  if (match === null) {
    const body = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
    return new Response(body, { headers: { ...extraHeaders, "content-type": "video/mp4", "content-length": String(size), "accept-ranges": "bytes" } });
  }
  const start = match[1] === "" ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] !== "" && match[2] !== "" ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    return new Response("Range not satisfiable", { status: 416, headers: { ...extraHeaders, "content-range": `bytes */${size}` } });
  }
  const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(body, {
    status: 206,
    headers: {
      ...extraHeaders,
      "content-type": "video/mp4",
      "content-length": String(end - start + 1),
      "content-range": `bytes ${start}-${end}/${size}`,
      "accept-ranges": "bytes",
    },
  });
}
