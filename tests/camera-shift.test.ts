/** A fixed camera still moves a little between photos; that must not read as stock. */
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  comparePlacement,
  decode,
  detect,
  type RGB,
} from "../src/server/shelf-analysis";
import { scaleThresholds } from "../src/server/stocked-thresholds";
import { placementSchema, settingsSchema } from "../src/server/validation";

const W = 420,
  H = 566,
  MARGIN = 24;
const whole = { x: 0, y: 0, width: 1, height: 1 };
const colours = ["#2b6cb0", "#c53030", "#2f855a", "#d69e2e", "#6b46c1"];

function bookcase(withBooks: boolean): Promise<Buffer> {
  const rects: string[] = [
    `<rect width="${W + 2 * MARGIN}" height="${H + 2 * MARGIN}" fill="#f4f1ea"/>`,
    `<rect x="${MARGIN + 15}" y="${MARGIN + 15}" width="390" height="536" fill="#cf731d"/>`,
  ];
  for (let row = 0; row < 5; row++) {
    const y = MARGIN + 50 + row * 93;
    rects.push(
      `<rect x="${MARGIN + 30}" y="${y}" width="360" height="77" fill="#642a0f"/>`,
    );
    if (withBooks)
      for (let i = 0; i < 14; i++)
        rects.push(
          `<rect x="${MARGIN + 33 + i * 25.5}" y="${y + 9}" width="23" height="66" fill="${colours[(i + row) % 5]}"/>`,
        );
  }
  return sharp(
    Buffer.from(
      `<svg width="${W + 2 * MARGIN}" height="${H + 2 * MARGIN}">${rects.join("")}</svg>`,
    ),
  )
    .png()
    .toBuffer();
}

/** The camera's view of the scene, moved by dx/dy pixels. */
async function photo(scene: Buffer, dx = 0, dy = 0): Promise<RGB> {
  return decode(
    await sharp(scene)
      .extract({ left: MARGIN + dx, top: MARGIN + dy, width: W, height: H })
      .png()
      .toBuffer(),
  );
}

async function setup() {
  const [emptyScene, fullScene] = await Promise.all([
    bookcase(false),
    bookcase(true),
  ]);
  const reference = await photo(emptyScene);
  const full = await detect(
    reference,
    await photo(fullScene),
    whole,
    settingsSchema.parse({}),
  );
  const settings = settingsSchema.parse(scaleThresholds(full.occupancy_ratio!));
  const read = async (scene: Buffer, dx: number, dy: number) =>
    (await detect(reference, await photo(scene, dx, dy), whole, settings))
      .classification;
  return { emptyScene, fullScene, read };
}

const nudges = [
  [0, 0],
  [5, 0],
  [-5, 0],
  [0, 7],
  [0, -7],
  [6, 6],
  [-8, -8],
];

for (const [dx, dy] of nudges) {
  test(`an empty bookcase reads Empty with the camera moved ${dx},${dy}px`, async () => {
    const { emptyScene, read } = await setup();
    assert.equal(await read(emptyScene, dx, dy), "Empty");
  });
  test(`a full bookcase reads Full with the camera moved ${dx},${dy}px`, async () => {
    const { fullScene, read } = await setup();
    assert.equal(await read(fullScene, dx, dy), "Full");
  });
}

const SHELVES = "tests/fixtures/shelves/";
const shelfRoi = { x: 0.05, y: 0.1, width: 0.9, height: 0.8 };
/** The fixture moved by dx/dy pixels, edges filled by repeating the border. */
async function shifted(file: string, dx: number, dy: number): Promise<RGB> {
  const pad = 16;
  const image = sharp(SHELVES + file);
  const { width, height } = await image.metadata();
  return decode(
    await sharp(
      await image
        .extend({
          top: pad,
          bottom: pad,
          left: pad,
          right: pad,
          extendWith: "copy",
        })
        .toBuffer(),
    )
      .extract({ left: pad + dx, top: pad + dy, width, height })
      .png()
      .toBuffer(),
  );
}

for (const [dx, dy] of nudges)
  test(`product arrangement is judged correctly with the camera moved ${dx},${dy}px`, async () => {
    const empty = await shifted("sh-01-reference.png", 0, 0);
    const arranged = await shifted("sh-01-full.png", 0, 0);
    const base = settingsSchema.parse({});
    const full = await detect(empty, arranged, shelfRoi, base);
    const settings = settingsSchema.parse(
      scaleThresholds(full.occupancy_ratio!),
    );
    const judge = async (file: string) => {
      const photo = await shifted(file, dx, dy);
      const stock = await detect(empty, photo, shelfRoi, settings);
      return (
        await comparePlacement(
          empty,
          arranged,
          photo,
          shelfRoi,
          settings,
          placementSchema.parse({}),
          stock,
        )
      ).status;
    };
    assert.equal(await judge("sh-01-full.png"), "Matches reference");
    assert.equal(await judge("sh-01-misplaced.png"), "Placement review");
  });
