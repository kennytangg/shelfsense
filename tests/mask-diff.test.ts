import { test } from "node:test";
import assert from "node:assert/strict";
import { diffMasks, GONE, ADDED } from "../src/server/mask-diff";

const width = 80;
const height = 40;
type Box = { left: number; top: number; width: number; height: number };
function mask(...boxes: Box[]) {
  const data = new Uint8Array(width * height);
  for (const b of boxes)
    for (let y = b.top; y < b.top + b.height; y++)
      data.fill(255, y * width + b.left, y * width + b.left + b.width);
  return data;
}
const pixel = (rgba: Uint8Array, x: number, y: number) => [
  ...rgba.slice((y * width + x) * 4, (y * width + x) * 4 + 4),
];
const clear = [0, 0, 0, 0];
const left = { left: 5, top: 10, width: 20, height: 20 };
const right = { left: 50, top: 10, width: 20, height: 20 };
const diff = (before: Uint8Array, after: Uint8Array) =>
  diffMasks(before, after, width, height);

test("stock that disappeared is marked red", () => {
  const out = diff(mask(left, right), mask(left));
  assert.deepEqual(pixel(out, 60, 20), [...GONE]);
  assert.deepEqual(pixel(out, 15, 20), clear);
});

test("stock that appeared is marked green", () => {
  const out = diff(mask(left), mask(left, right));
  assert.deepEqual(pixel(out, 60, 20), [...ADDED]);
  assert.deepEqual(pixel(out, 15, 20), clear);
});

test("one item gone and another added are marked at the same time", () => {
  const out = diff(mask(left), mask(right));
  assert.deepEqual(pixel(out, 15, 20), [...GONE]);
  assert.deepEqual(pixel(out, 60, 20), [...ADDED]);
});

test("identical masks produce a fully transparent overlay", () => {
  assert.ok(diff(mask(left), mask(left)).every((v) => v === 0));
});

test("a two-pixel camera wobble is not reported as stock moving", () => {
  const shifted = { ...left, left: left.left + 2, top: left.top + 2 };
  assert.ok(diff(mask(left), mask(shifted)).every((v) => v === 0));
});

test("changes touching the edge of the zone are kept", () => {
  const corner = { left: 0, top: 0, width: 20, height: 20 };
  assert.deepEqual(pixel(diff(mask(corner), mask()), 0, 0), [...GONE]);
});
