import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { requireLocalMedia } from "../scripts/backup.mjs";
import { NO_GAIN, removeGain } from "../src/server/exposure";
import { imageStream, readImage } from "../src/server/storage";
import { recordQuery, timed } from "../src/server/timing";

test("storage readImage and imageStream convert missing local files into 404 HttpError", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shelfsense-storage-"));
  const previousMediaDir = process.env.MEDIA_DIR;
  process.env.MEDIA_DIR = dir;
  const missingKey = "11111111-1111-4111-8111-111111111111.png";
  try {
    await assert.rejects(
      () => readImage(missingKey),
      (err: unknown) =>
        err instanceof Error &&
        "status" in err &&
        err.status === 404 &&
        err.message === "Image not found.",
    );
    await assert.rejects(
      () => imageStream(missingKey),
      (err: unknown) =>
        err instanceof Error &&
        "status" in err &&
        err.status === 404 &&
        err.message === "Image not found.",
    );
  } finally {
    if (previousMediaDir === undefined) delete process.env.MEDIA_DIR;
    else process.env.MEDIA_DIR = previousMediaDir;
    await rm(dir, { recursive: true, force: true });
  }
});

test("requireLocalMedia accepts local keys and rejects Vercel Blob assets", () => {
  assert.doesNotThrow(() =>
    requireLocalMedia(["11111111-1111-4111-8111-111111111111.png"]),
  );
  assert.throws(
    () => requireLocalMedia(["blob:media/shelf-1/frame.png"]),
    /Vercel Blob assets/,
  );
});

test("removeGain returns the input Buffer unchanged on NO_GAIN", () => {
  const bytes = Buffer.from([12, 34, 56, 78, 90, 120]);
  assert.equal(removeGain(bytes, NO_GAIN), bytes);
});

test("timed and recordQuery isolate query counts across concurrent async flows and bubble into parent spans", async () => {
  const previousTiming = process.env.SHELFSENSE_TIMING;
  const previousLog = console.log;
  const messages: string[] = [];
  process.env.SHELFSENSE_TIMING = "1";
  console.log = (...args: unknown[]) => {
    messages.push(args.map((part) => String(part)).join(" "));
  };
  try {
    await Promise.all([
      timed("concurrent.parent", async () => {
        recordQuery();
        await new Promise((resolve) => setTimeout(resolve, 15));
        await timed("concurrent.child", async () => {
          recordQuery();
          recordQuery();
        });
      }),
      timed("concurrent.peer", async () => {
        recordQuery();
        await new Promise((resolve) => setTimeout(resolve, 15));
        recordQuery();
      }),
    ]);
  } finally {
    console.log = previousLog;
    if (previousTiming === undefined) delete process.env.SHELFSENSE_TIMING;
    else process.env.SHELFSENSE_TIMING = previousTiming;
  }

  const byLabel = new Map<string, string>();
  for (const message of messages) {
    for (const label of [
      "concurrent.child",
      "concurrent.parent",
      "concurrent.peer",
    ]) {
      if (message.includes(label)) byLabel.set(label, message);
    }
  }
  assert.match(byLabel.get("concurrent.child") ?? "", /queries=2\b/);
  assert.match(byLabel.get("concurrent.parent") ?? "", /queries=3\b/);
  assert.match(byLabel.get("concurrent.peer") ?? "", /queries=2\b/);
});
