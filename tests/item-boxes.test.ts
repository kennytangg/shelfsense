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
