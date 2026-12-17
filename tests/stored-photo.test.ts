import { test } from "node:test";
import assert from "node:assert/strict";
import { storedPhoto, FILL } from "../src/server/stored-photo";
import type { RGB } from "../src/server/shelf-analysis";

const width = 400;
const height = 200;
const image = () => ({
  width,
  height,
  data: Buffer.alloc(width * height * 3, 200),
});
const at = (photo: RGB, x: number, y: number) =>
  photo.data[(y * photo.width + x) * 3];
const left = { x: 0.25, y: 0.25, width: 0.25, height: 0.5 };
const right = { x: 0.5, y: 0.25, width: 0.25, height: 0.5 };

test("only the zones and a small margin are kept", () => {
  const { image: out, crop } = storedPhoto(image(), [
    { roi: left, readable: true },
    { roi: right, readable: true },
  ]);
  assert.deepEqual([out.width, out.height], [216, 108]);
  assert.deepEqual(crop, { x: 0.23, y: 0.23, width: 0.54, height: 0.54 });
});

test("pixels outside the crop do not reach the stored photo", () => {
  const photo = image();
  for (let y = 0; y < height; y++)
    photo.data.fill(7, y * width * 3, (y * width + 60) * 3);
  const { image: out } = storedPhoto(photo, [{ roi: left, readable: true }]);
  assert.ok(!out.data.includes(7));
});

test("a zone that could not be read is blanked, the others are kept", () => {
  const { image: out } = storedPhoto(image(), [
    { roi: left, readable: true },
    { roi: right, readable: false },
  ]);
  assert.equal(at(out, 50, 50), 200);
  assert.equal(at(out, 160, 50), FILL);
});

test("when no zone could be read nothing of the photo is kept", () => {
  const { image: out } = storedPhoto(image(), [
    { roi: left, readable: false },
    { roi: right, readable: false },
  ]);
  assert.ok(out.data.every((v) => v === FILL));
});

test("a shelf with no zones drawn yet keeps nothing of the photo", () => {
  const { image: out, crop } = storedPhoto(image(), [
    { roi: null, readable: false },
  ]);
  assert.ok(out.data.every((v) => v === FILL));
  assert.deepEqual(crop, { x: 0, y: 0, width: 1, height: 1 });
});

test("the margin stops at the edge of the photo", () => {
  const whole = { x: 0, y: 0, width: 1, height: 1 };
  const { image: out, crop } = storedPhoto(image(), [
    { roi: whole, readable: true },
  ]);
  assert.deepEqual([out.width, out.height], [width, height]);
  assert.deepEqual(crop, whole);
});

test("the input photo is not modified", () => {
  const photo = image();
  storedPhoto(photo, [{ roi: left, readable: false }]);
  assert.ok(photo.data.every((v) => v === 200));
});
