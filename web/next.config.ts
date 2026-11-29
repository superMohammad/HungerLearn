import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Uploads are accepted up to 20 MB (MAX_UPLOAD_BYTES in src/lib/user-messages.ts). Both limits sit in front of
  // the upload server actions (Next's defaults are 1 MB and 10 MB), with headroom for the multipart envelope.
  experimental: {
    serverActions: { bodySizeLimit: "21mb" },
    proxyClientMaxBodySize: "21mb",
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
