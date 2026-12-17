import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evaluate,
  labelFor,
  parseManifest,
  shortfalls,
} from "../scripts/retail-eval";

const top = { x: 0.05, y: 0.1, width: 0.9, height: 0.39 };
const bottom = { x: 0.05, y: 0.51, width: 0.9, height: 0.39 };
const all = { x: 0.05, y: 0.1, width: 0.9, height: 0.8 };
const set = (
  name: string,
  zones: object[],
  frames: object[],
): Record<string, unknown> => ({
  name,
  reference: "sh-01-reference.png",
  stocked: "sh-01-full.png",
  zones,
  frames,
});
const twoRows = [
  { name: "top", roi: top, items_full: 9 },
  { name: "bottom", roi: bottom, items_full: 9 },
];

test("labels come from item counts on the 11% / 30% rule", () => {
  assert.equal(labelFor(0, 20), "Empty");
  assert.equal(labelFor(1, 20), "Empty");
  assert.equal(labelFor(4, 20), "Low");
  assert.equal(labelFor(5, 20), "Low");
  assert.equal(labelFor(7, 20), "Full");
  assert.equal(labelFor(20, 20), "Full");
});

test("counts within 5 points of a cut-off are refused", () => {
  for (const present of [2, 3, 6])
    assert.throws(() => labelFor(present, 20), /too close/, String(present));
});

test("a manifest must count every zone in every frame", () => {
  const frame = { file: "sh-01-low.png", items: { top: 9 } };
  assert.throws(
    () => parseManifest({ sets: [set("a", twoRows, [frame])] }),
    /bottom/,
  );
});

test("a manifest cannot count more items than the full zone holds", () => {
  const frame = { file: "sh-01-low.png", items: { top: 10, bottom: 0 } };
  assert.throws(
    () => parseManifest({ sets: [set("a", twoRows, [frame])] }),
    /only 9/,
  );
});

test("a manifest cannot read files outside its folder", () => {
  const frame = { file: "../secret.png", items: { top: 9, bottom: 9 } };
  assert.throws(() => parseManifest({ sets: [set("a", twoRows, [frame])] }));
});

test("each zone of each frame is scored against its label", async () => {
  const manifest = parseManifest({
    sets: [
      set("rows", twoRows, [
        { file: "sh-01-full.png", items: { top: 9, bottom: 9 } },
        { file: "sh-01-low.png", items: { top: 4, bottom: 0 } },
      ]),
      set(
        "whole",
        [{ name: "all", roi: all, items_full: 18 }],
        [{ file: "sh-01-low.png", items: { all: 4 } }],
      ),
    ],
  });
  const result = await evaluate(manifest, "tests/fixtures/shelves");
  assert.equal(result.total, 5);
  assert.equal(result.correct, 5);
  assert.equal(result.accuracy, 1);
  assert.equal(result.images, 3);
  assert.equal(result.matrix.Full.Full, 3);
  assert.equal(result.matrix.Empty.Empty, 1);
  assert.equal(result.matrix.Low.Low, 1);
});

test("a photo the detector refuses counts against accuracy", async () => {
  const manifest = parseManifest({
    sets: [
      set("rows", twoRows, [
        { file: "mismatched.png", items: { top: 9, bottom: 9 } },
      ]),
    ],
  });
  const result = await evaluate(manifest, "tests/fixtures/shelves");
  assert.equal(result.correct, 0);
  assert.equal(result.matrix.Full.Review, 2);
  assert.equal(result.misses.length, 2);
});

test("a test set that is too small is named as such", () => {
  const messages = shortfalls({ sets: 1, images: 5, total: 10 });
  assert.equal(messages.length, 3);
  assert.deepEqual(shortfalls({ sets: 3, images: 20, total: 60 }), []);
});
