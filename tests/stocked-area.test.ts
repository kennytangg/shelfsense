/** Only places where the full photo has products count as stock. */
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { decode, detect, type RGB } from "../src/server/shelf-analysis";
import { calibratedSettings } from "../src/server/stocked-thresholds";
import { settingsSchema } from "../src/server/validation";

const whole = { x: 0, y: 0, width: 1, height: 1 };
const colours = ["#2b6cb0", "#c53030", "#2f855a", "#6b46c1"];
const product = (i: number) =>
  `<rect x="${50 + i * 52}" y="110" width="44" height="120" fill="${colours[i % 4]}"/>`;
/** A shelf across the top two thirds of the frame, with bare floor below it. */
function photo(extra: string): Promise<RGB> {
  const svg = `<svg width="640" height="480">
    <rect width="640" height="480" fill="#d9d4c7"/>
    <rect x="30" y="230" width="580" height="16" fill="#5b4a3a"/>
    <rect x="30" y="70" width="580" height="12" fill="#5b4a3a"/>
    ${extra}</svg>`;
  return sharp(Buffer.from(svg))
    .png()
    .toBuffer()
    .then((b) => decode(b));
}
const products = (count: number) =>
  Array.from({ length: count }, (_, i) => product(i)).join("");
const onTheFloor = `<rect x="80" y="330" width="330" height="120" fill="#8a3b12"/>`;

async function read(extra: string) {
  const empty = await photo("");
  const full = await detect(
    empty,
    await photo(products(11)),
    whole,
    settingsSchema.parse({}),
  );
  const settings = await calibratedSettings(settingsSchema.parse({}), full);
  return (await detect(empty, await photo(extra), whole, settings))
    .classification;
}

test("a bare shelf is Empty", async () => {
  assert.equal(await read(""), "Empty");
});
test("something big on the floor is not stock", async () => {
  assert.equal(await read(onTheFloor), "Empty");
});
test("something on the floor does not turn a Low shelf Full", async () => {
  assert.equal(await read(products(2) + onTheFloor), "Low");
});
test("one product left is Low, not Empty", async () => {
  assert.equal(await read(products(1)), "Low");
});
test("a fully stocked shelf is Full", async () => {
  assert.equal(await read(products(11)), "Full");
});
