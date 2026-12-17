/** On the hosted site every photo arrives as a ticket; only the folder watcher may deduplicate. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { imageRequest } from "../src/server/http";

const hosted = (fields: object) =>
  imageRequest(
    new Request("http://localhost/api/shelves/s1/analyses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upload_ticket: "t", ...fields }),
    }),
    "s1",
    "analyses",
    async () => ({
      bytes: Buffer.from("photo"),
      remove: async () => {},
      uploadId: "u1",
      expectedVersion: 1,
    }),
  );

test("a photo staff upload is checked again even if it was seen before", async () => {
  assert.equal((await hosted({})).deduplicate, false);
});

test("a photo from the folder watcher is deduplicated", async () => {
  assert.equal((await hosted({ ingestion: true })).deduplicate, true);
});
