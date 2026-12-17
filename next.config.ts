import type { NextConfig } from "next";
/**
 * No script-src: Next.js emits inline scripts that would need per-request
 * nonces. These directives still stop framing, plugin content and form or
 * <base> hijacking.
 */
const CONTENT_SECURITY_POLICY = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");
const config: NextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          {
            key: "Permissions-Policy",
            value:
              "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
          },
          { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
        ],
      },
    ];
  },
  distDir: process.env.NEXT_DIST_DIR || ".next",
  serverExternalPackages: ["@techstark/opencv-js", "sharp", "pg"],
  outputFileTracingExcludes: {
    "/*": ["./backend/**/*", "./media/**/*", "./.env*"],
  },
};
export default config;
