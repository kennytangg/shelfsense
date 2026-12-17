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
