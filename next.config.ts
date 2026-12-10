import type { NextConfig } from "next";

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseHostname = supabaseUrl ? new URL(supabaseUrl).hostname : undefined;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep build tracing and Turbopack inside this application even when a
  // developer has unrelated lockfiles in a parent/home directory.
  outputFileTracingRoot: process.cwd(),
  // nodemailer (order emails over Gmail SMTP) uses Node's net/tls modules and
  // is not on Next.js's built-in opt-out list, so it is loaded with native
  // require instead of being bundled.
  serverExternalPackages: ["nodemailer", "web-push"],
  turbopack: {
    root: process.cwd(),
  },
  // Produces a minimal .next/standalone server (see Dockerfile) instead of
  // requiring the full node_modules tree in the runtime image.
  output: process.env.NEXT_BUILD_SKIP_STANDALONE === "1" ? undefined : "standalone",
  images: {
    unoptimized: true,
    remotePatterns: supabaseHostname
      ? [
          {
            protocol: "https",
            hostname: supabaseHostname,
            pathname: "/storage/v1/object/public/**",
          },
        ]
      : [],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              // Next.js dev mode (HMR/React Refresh) needs 'unsafe-eval';
              // production builds don't.
              `script-src 'self' 'unsafe-inline'${
                process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""
              }`,
              "script-src-attr 'none'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: https:",
              "connect-src 'self' https://*.supabase.co",
              "object-src 'none'",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
    ];
  },
};

export default nextConfig;
