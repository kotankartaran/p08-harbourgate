import type { NextConfig } from "next";

/**
 * Production build  -> static export into ./out (served by Nginx on the web tier).
 * Development (`npm run dev`) -> /api/* is proxied to a local app tier
 *   (python3 ../app-tier/app.py) so the Console works on your laptop too.
 *
 * Cache Components and Partial Prefetching are NOT enabled: Next.js does not
 * support them together with `output: "export"`.
 */
const isProd = process.env.NODE_ENV === "production";
const devApi = process.env.P08_API ?? "http://127.0.0.1:5000";
const devAis = process.env.P08_AIS ?? "http://127.0.0.1:5100";

const nextConfig: NextConfig = {
  output: isProd ? "export" : undefined,
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  ...(isProd
    ? {}
    : {
        async rewrites() {
          return [
            // live ships come from the AIS relay (web tier), everything else from the app tier
            { source: "/api/ais", destination: `${devAis}/ais` },
            { source: "/api/gate/:path*", destination: `${devAis}/:path*` },
            { source: "/api/:path*", destination: `${devApi}/:path*` },
          ];
        },
      }),
};

export default nextConfig;
