import { test } from "node:test";
import assert from "node:assert/strict";
import { boxesInZone } from "../scripts/sample-boxes";
import MARKED from "../scripts/sample-boxes.json";
import { roiSchema } from "../src/server/validation";

const whole = { x: 0, y: 0, width: 1, height: 1 };

test("marked boxes become fractions of the zone", () => {
  const marked = { width: 200, height: 100, boxes: [[20, 10, 60, 50]] };
  const rounded = boxesInZone(marked, whole).map((box) =>
    Object.fromEntries(
      Object.entries(box).map(([key, value]) => [key, +value.toFixed(6)]),
    ),
  );
  assert.deepEqual(rounded, [{ x: 0.1, y: 0.1, width: 0.2, height: 0.4 }]);
  // The bottom half of the photo: the box's centre is above it.
  assert.deepEqual(
    boxesInZone(marked, { x: 0, y: 0.5, width: 1, height: 0.5 }),
    [],
  );
});

test("every sample photo has marked items that fit inside it", () => {
  const photos = Object.entries(MARKED);
  assert.equal(photos.length, 14);
  for (const [photo, marked] of photos) {
    const boxes = boxesInZone(marked, whole);
    assert.ok(boxes.length > 0, `${photo} has no marked items`);
    assert.equal(boxes.length, marked.boxes.length, photo);
    for (const box of boxes) assert.ok(roiSchema.safeParse(box).success, photo);
  }
});
