import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import {
  decode,
  detect,
  classify,
  comparePlacement,
  MAX_BYTES,
} from "../src/server/shelf-analysis";
import {
  roiSchema,
  settingsSchema,
  placementSchema,
} from "../src/server/validation";
const settings = settingsSchema.parse({}),
  roi = roiSchema.parse({});
test("threshold equality and validation", () => {
  for (const [ratio, status] of [
    [0, "Empty"],
    [0.109999, "Empty"],
    [0.11, "Low"],
    [0.3, "Low"],
    [0.300001, "Full"],
    [1, "Full"],
  ] as const)
    assert.equal(classify(ratio, settings), status);
  assert.throws(() =>
    settingsSchema.parse({ empty_threshold: 0.8, full_threshold: 0.6 }),
  );
  assert.throws(() => settingsSchema.parse({ morphology_size: 2 }));
  assert.throws(() => roiSchema.parse({ x: 0.5, width: 0.8 }));
  assert.throws(() => placementSchema.parse({ mismatch_threshold: 0 }));
});
test("byte, format, dimensions and EXIF decoding", async () => {
  await assert.rejects(decode(Buffer.from("bad")));
  await assert.rejects(decode(Buffer.alloc(MAX_BYTES + 1)), { status: 413 });
  for (const [width, height, format] of [
    [20, 20, "png"],
    [64, 64, "gif"],
    [5000, 4100, "png"],
  ] as const) {
    const data = await sharp({
      create: { width, height, channels: 3, background: "green" },
    })
      .toFormat(format)
      .toBuffer();
    await assert.rejects(decode(data), { status: 422 });
  }
  const jpeg = await sharp({
    create: { width: 100, height: 70, channels: 3, background: "green" },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const oriented = await decode(jpeg);
  assert.equal(oriented.width, 70);
  assert.equal(oriented.height, 100);
});
test("trusted managed PNGs retain pixel limits while allowing JPEG normalization growth", async () => {
  const data = await sharp({
    create: { width: 80, height: 80, channels: 3, background: "green" },
  })
    .png()
    .toBuffer();
  const expanded = Buffer.concat([data, Buffer.alloc(MAX_BYTES)]);
  await assert.rejects(decode(expanded), { status: 413 });
  assert.equal((await decode(expanded, true)).width, 80);
});

test("quality guards retain null measurements", async () => {
  const reference = await decode(
    await readFile("tests/fixtures/shelves/sh-01-reference.png"),
  );
  for (const value of [0, 120, 255]) {
    const current = {
      data: Buffer.alloc(reference.data.length, value),
      width: reference.width,
      height: reference.height,
    };
    const result = await detect(reference, current, roi, settings);
    assert.equal(result.outcome, "Review required");
    assert.equal(result.classification, null);
  }
});
test("frozen stock and historical placement results match expected detector outputs", async () => {
  const manifest = JSON.parse(
      await readFile("tests/fixtures/shelves/manifest.json", "utf8"),
    ),
    baseline = JSON.parse(
      await readFile("tests/fixtures/detector-expected.json", "utf8"),
    );
  for (const e of manifest.shelves) {
    const reference = await decode(
        await readFile("tests/fixtures/shelves/" + e.reference),
      ),
      expected = await decode(
        await readFile("tests/fixtures/shelves/" + e.samples.full.file),
      );
    for (const [name, sample] of Object.entries(e.samples) as [
      string,
      { file: string },
    ][]) {
      const current = await decode(
          await readFile("tests/fixtures/shelves/" + sample.file),
        ),
        stock = await detect(reference, current, e.roi, settings),
        p = await comparePlacement(
          reference,
          expected,
          current,
          e.roi,
          settings,
          placementSchema.parse({}),
          stock,
        ),
        py = baseline.find(
          (b: { identifier: string; sample: string }) =>
            b.identifier === e.identifier && b.sample === name,
        );
      assert.equal(stock.outcome, py.outcome);
      assert.equal(stock.classification, py.classification);
      assert.equal(stock.occupancy_ratio, py.occupancy_ratio);
      assert.equal(p.status, py.placement.status);
      assert.equal(p.mismatch_ratio, py.placement.mismatch_ratio);
      assert.equal(p.compared_ratio, py.placement.compared_ratio);
      if (stock.mask)
        assert.equal(
          stock.mask.data.filter((v) => v !== 0).length /
            stock.mask.data.length,
          stock.occupancy_ratio,
        );
    }
  }
});

const defaultSettings = {
  difference_threshold: 25,
  processing_width: 640,
  morphology_size: 3,
  min_component_pixels: 25,
  empty_threshold: 0.05,
  full_threshold: 0.6,
  stocked_coverage: null,
  stocked_algorithm: null,
  stocked_mask: null,
};

test("detect skips overlay encoding when overlay is false while keeping occupancy metrics identical", async () => {
  const width = 120;
  const height = 90;
  const emptyData = Buffer.alloc(width * height * 3, 180);
  const fullData = Buffer.from(emptyData);
  for (let y = 20; y < 70; y++) {
    for (let x = 25; x < 95; x++) {
      const idx = (y * width + x) * 3;
      fullData[idx] = 40;
      fullData[idx + 1] = 90;
      fullData[idx + 2] = 150;
    }
  }
  const ref = { width, height, channels: 3 as const, data: emptyData };
  const cur = { width, height, channels: 3 as const, data: fullData };
  const roi = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
  const withOverlay = await detect(ref, cur, roi, defaultSettings, {
    overlay: true,
  });
  const withoutOverlay = await detect(ref, cur, roi, defaultSettings, {
    overlay: false,
  });

  assert.ok(withOverlay.overlay);
  assert.equal(withoutOverlay.overlay, undefined);
  assert.equal(withoutOverlay.occupancy_ratio, withOverlay.occupancy_ratio);
  assert.equal(withoutOverlay.outcome, withOverlay.outcome);
  assert.deepEqual(withoutOverlay.warnings, withOverlay.warnings);
});
