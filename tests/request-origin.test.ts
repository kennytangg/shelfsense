import { test } from "node:test";
import assert from "node:assert/strict";
import { isCrossSiteWrite } from "../src/server/request-origin";

const call = (method: string, headers: Record<string, string> = {}) =>
  isCrossSiteWrite(
    new Request("https://shelves.example/api/shelves", { method, headers }),
  );

test("browser writes from another site are refused", () => {
  assert.equal(call("POST", { "Sec-Fetch-Site": "cross-site" }), true);
  assert.equal(call("DELETE", { "Sec-Fetch-Site": "same-site" }), true);
  assert.equal(call("PATCH", { Origin: "https://evil.example" }), true);
  assert.equal(
    call("POST", { Origin: "https://shelves.example.evil.example" }),
    true,
  );
  assert.equal(call("POST", { Origin: "null" }), true);
});

test("the app's own pages, address-bar visits and non-browser clients are allowed", () => {
  assert.equal(call("POST", { "Sec-Fetch-Site": "same-origin" }), false);
  assert.equal(call("POST", { "Sec-Fetch-Site": "none" }), false);
  assert.equal(call("POST", { Origin: "https://shelves.example" }), false);
  // The folder uploader, curl and tests send neither header.
  assert.equal(call("POST"), false);
  // A proxy may present the public host separately from the internal URL.
  assert.equal(
    isCrossSiteWrite(
      new Request("http://internal:3000/api/shelves", {
        method: "POST",
        headers: {
          Origin: "https://shelves.example",
          "X-Forwarded-Host": "shelves.example",
        },
      }),
    ),
    false,
  );
});

test("reads are never refused, so photos and pages still load cross-site safely", () => {
  assert.equal(call("GET", { "Sec-Fetch-Site": "cross-site" }), false);
  assert.equal(call("HEAD", { Origin: "https://evil.example" }), false);
});
