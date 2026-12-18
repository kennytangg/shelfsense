import { test } from "node:test";
import assert from "node:assert/strict";
import { itemBoxes } from "../src/server/item-boxes";

function mask(rows: string[]) {
  return Uint8Array.from(rows.join(""), (c) => (c === "#" ? 255 : 0));
}

test("each separate patch of stock gets its own box, largest first", () => {
  const rows = [
    "..........",
    ".##...###.",
    ".##...###.",
    "......###.",
    "..........",
  ];
  assert.deepEqual(itemBoxes(mask(rows), 10, 5), [
    { x: 0.6, y: 0.2, width: 0.3, height: 0.6 },
    { x: 0.1, y: 0.2, width: 0.2, height: 0.4 },
  ]);
});

test("touching patches share a box and specks are ignored", () => {
  const width = 40,
    data = new Uint8Array(width * 40);
  for (let y = 5; y < 15; y++)
    for (let x = 5; x < 25; x++) data[y * width + x] = 255;
  data[35 * width + 35] = 255;
  assert.equal(itemBoxes(data, width, 40).length, 1);
});

test("an empty mask has no items", () => {
  assert.deepEqual(itemBoxes(new Uint8Array(100), 10, 10), []);
});

/** A 100x100 scene: a large product top left and a small patch bottom right. */
function scene(patchHasDetail: boolean) {
  const size = 100,
    data = new Uint8Array(size * size),
    empty = new Uint8Array(size * size),
    photo = new Uint8Array(size * size);
  const stripes = (x: number, contrast: number) =>
    120 + (x % 4 < 2 ? contrast : -contrast);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      empty[p] = photo[p] = stripes(x, 15);
      if (x >= 5 && x < 55 && y >= 5 && y < 55) {
        data[p] = 255;
        photo[p] = stripes(x, 90);
      }
      if (x >= 70 && x < 90 && y >= 80 && y < 92) {
        data[p] = 255;
        photo[p] = patchHasDetail ? stripes(x, 90) : stripes(x, 15) - 40;
      }
    }
  return { data, empty, photo, size };
}

test("a shadow on the bare shelf is not outlined as an item", () => {
  const { data, empty, photo, size } = scene(false);
  const boxes = itemBoxes(data, size, size, { empty, photo });
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].x, 0.05);
});

test("a small product with its own detail is still outlined", () => {
  const { data, empty, photo, size } = scene(true);
  assert.equal(itemBoxes(data, size, size, { empty, photo }).length, 2);
});

/** Fills a rectangle of a `size`-wide mask with stock. */
function fill(
  data: Uint8Array,
  size: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
) {
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) data[y * size + x] = 255;
}

test("slivers of stock side by side on one row share a box", () => {
  const size = 200,
    data = new Uint8Array(size * size);
  // Five thin slivers, each below the size of an item, with gaps between them.
  for (const x of [50, 60, 70, 80, 90]) fill(data, size, x, x + 3, 40, 70);
  assert.deepEqual(itemBoxes(data, size, size), [
    { x: 0.25, y: 0.2, width: 0.215, height: 0.15 },
  ]);
});

test("items close together keep their own boxes", () => {
  const size = 200,
    data = new Uint8Array(size * size);
  fill(data, size, 20, 60, 100, 160);
  fill(data, size, 63, 103, 100, 160);
  // A sliver between the two items must not bridge them.
  fill(data, size, 61, 62, 120, 140);
  assert.equal(itemBoxes(data, size, size).length, 2);
});

test("slivers on different rows are not joined", () => {
  const size = 200,
    data = new Uint8Array(size * size);
  for (const y of [20, 60, 100, 140]) fill(data, size, 50, 53, y, y + 30);
  assert.deepEqual(itemBoxes(data, size, size), []);
});
