import type { NextConfig } from "next";

// Baseline security headers for every response. A Content-Security-Policy
// is deliberately not in this list yet: the app shell relies on inline
// runtime scripts and styles from Next, on blob: downloads for exports,
// and on data: cover images, so a strict policy written without a full
// browser audit would either break the studio or be weakened to the
// point of theatre. The headers below are the safe subset that cannot
// break the app. See the Strike 2 PR body for the reasoning.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  typedRoutes: false,
  // The cover artwork lives in the repository as base64 text and is
  // read from disk at request time (see lib/cover-art-files.ts); make
  // sure both functions that read it carry the files when deployed.
  outputFileTracingIncludes: {
    "/cover-art/[file]": ["./cover-art-src/**"],
    "/api/export": ["./cover-art-src/**"],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  turbopack: {
    rules: {
      "*.woff": {
        loaders: [{ loader: "./scripts/woff-data-loader.cjs" }],
        as: "*.js",
      },
    },
  },
};

export default nextConfig;
