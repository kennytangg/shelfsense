import { test } from "node:test";
import assert from "node:assert/strict";
import config from "../next.config";

test("every response carries anti-framing, sniffing and referrer headers", async () => {
  const rules = await config.headers!();
  const all = rules.find((rule) => rule.source === "/:path*");
  assert.ok(all, "a rule must cover every path");
  const headers = Object.fromEntries(all.headers.map((h) => [h.key, h.value]));
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["X-Frame-Options"], "DENY");
  assert.equal(headers["Referrer-Policy"], "no-referrer");
  assert.match(headers["Permissions-Policy"], /camera=\(self\)/);
  // The camera is kept for a future capture feature; everything else is off.
  assert.match(headers["Permissions-Policy"], /microphone=\(\)/);
  const csp = headers["Content-Security-Policy"];
  for (const directive of [
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ])
    assert.ok(csp.includes(directive), directive);
  // No script-src: Next.js inline scripts would need a nonce, so it is not set.
  assert.ok(!csp.includes("script-src"));
});
