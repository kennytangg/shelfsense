/**
 * `npm run eval:simulated`: scores the detector on generated shelf photos whose item counts
 * are known exactly (the prototype brief allows simulated photos). The photos vary in ways
 * the detector was not tuned for: colours, product sizes, camera nudges, exposure, noise and
 * JPEG compression. Real retail photos (`npm run eval`) remain the stronger evidence.
 * `--out DIR` keeps the generated photos and manifest; `--seed N` makes a different set.
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { EMPTY_LEVEL, FULL_LEVEL } from "../src/server/stocked-thresholds";
import {
  evaluate,
  parseManifest,
  shortfalls,
  type Manifest,
} from "./retail-eval";

const TARGET = 0.85;
const SEED = 20261217;
const SETS = 6;
const FRAMES_PER_SET = 7;
const WIDTH = 1200;
const HEIGHT = 800;
/** Same 5-point margin as hand-counted labels. */
const MARGIN = 0.05;

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const between = (rng: Rng, low: number, high: number) =>
  low + rng() * (high - low);
const pick = <T>(rng: Rng, items: readonly T[]) =>
  items[Math.floor(rng() * items.length)];
const hsl = (h: number, s: number, l: number) =>
  `hsl(${Math.round(h)},${Math.round(s)}%,${Math.round(l)}%)`;

interface Row {
  name: string;
  top: number;
  height: number;
  slots: number;
}
interface Design {
  wall: string;
  back: string;
  board: string;
  left: number;
  right: number;
  rows: Row[];
  colours: string[];
  /** Per slot: height share of the row and colour. */
  products: { height: number; colour: string; label: string }[][];
  light: { angle: number; strength: number };
}

function design(rng: Rng): Design {
  const rowCount = pick(rng, [2, 3, 3, 4]);
  const left = between(rng, 40, 120),
    right = WIDTH - between(rng, 40, 120);
  const top = between(rng, 40, 90),
    bottom = HEIGHT - between(rng, 40, 90);
  const rowHeight = (bottom - top) / rowCount;
  const backHue = between(rng, 0, 360);
  const back = hsl(backHue, between(rng, 5, 40), between(rng, 25, 85));
  const colours = Array.from({ length: 5 }, (_, i) =>
    // One brand colour in five sits close to the back panel, which is the hard case.
    i === 0
      ? hsl(
          backHue + between(rng, -20, 20),
          between(rng, 10, 50),
          between(rng, 25, 80),
        )
      : hsl(between(rng, 0, 360), between(rng, 30, 90), between(rng, 25, 70)),
  );
  const rows: Row[] = Array.from({ length: rowCount }, (_, i) => ({
    name: `Row ${i + 1}`,
    top: top + i * rowHeight,
    height: rowHeight,
    slots: Math.floor(between(rng, 14, 23)),
  }));
  return {
    wall: hsl(between(rng, 0, 360), between(rng, 0, 25), between(rng, 55, 92)),
    back,
    board: hsl(between(rng, 0, 360), between(rng, 0, 30), between(rng, 15, 60)),
    left,
    right,
    rows,
    colours,
    products: rows.map((row) =>
      Array.from({ length: row.slots }, () => ({
        height: between(rng, 0.62, 0.86),
        colour: pick(rng, colours),
        label: hsl(
          between(rng, 0, 360),
          between(rng, 20, 60),
          between(rng, 75, 95),
        ),
      })),
    ),
    light: { angle: between(rng, 0, 360), strength: between(rng, 0, 0.25) },
  };
}

const BOARD = 14;

function svg(d: Design, present: boolean[][]): string {
  const parts = [
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${d.wall}"/>`,
    `<rect x="${d.left}" y="${d.rows[0].top}" width="${d.right - d.left}" height="${d.rows.at(-1)!.top + d.rows.at(-1)!.height - d.rows[0].top}" fill="${d.back}"/>`,
  ];
  d.rows.forEach((row, r) => {
    const floor = row.top + row.height - BOARD;
    parts.push(
      `<rect x="${d.left - 6}" y="${floor}" width="${d.right - d.left + 12}" height="${BOARD}" fill="${d.board}"/>`,
    );
    const slot = (d.right - d.left - 16) / row.slots;
    d.products[r].forEach((product, i) => {
      if (!present[r][i]) return;
      const w = slot * 0.88,
        h = (row.height - BOARD - 10) * product.height,
        x = d.left + 8 + i * slot + (slot - w) / 2,
        y = floor - h;
      parts.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w * 0.12}" fill="${product.colour}"/>`,
        `<rect x="${x + w * 0.12}" y="${y + h * 0.3}" width="${w * 0.76}" height="${h * 0.25}" fill="${product.label}"/>`,
      );
    });
  });
  const { angle, strength } = d.light;
  parts.push(
    `<defs><linearGradient id="l" gradientTransform="rotate(${angle} .5 .5)"><stop offset="0" stop-color="#fff" stop-opacity="${strength}"/><stop offset="1" stop-color="#000" stop-opacity="${strength}"/></linearGradient></defs>`,
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#l)"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${parts.join("")}</svg>`;
}

/** A photo of the scene: camera nudge and zoom, exposure, sensor noise, JPEG. */
async function photograph(scene: string, rng: Rng): Promise<Buffer> {
  const zoom = between(rng, 1, 1.01),
    w = Math.round(WIDTH / zoom),
    h = Math.round(HEIGHT / zoom),
    left = Math.round((WIDTH - w) / 2 + between(rng, -0.01, 0.01) * WIDTH),
    top = Math.round((HEIGHT - h) / 2 + between(rng, -0.01, 0.01) * HEIGHT),
    pad = 40;
  // Padding and cropping in one pipeline would crop first, so they are two steps.
  const padded = await sharp(Buffer.from(scene))
    .extend({
      top: pad,
      bottom: pad,
      left: pad,
      right: pad,
      extendWith: "copy",
    })
    .png()
    .toBuffer();
  const { data, info } = await sharp(padded)
    .extract({ left: left + pad, top: top + pad, width: w, height: h })
    .resize(WIDTH, HEIGHT, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const gain = between(rng, 0.9, 1.1),
    sigma = between(rng, 1, 4);
  for (let i = 0; i < data.length; i++) {
    const noise = (rng() + rng() + rng() - 1.5) * 2 * sigma;
    data[i] = Math.max(0, Math.min(255, Math.round(data[i] * gain + noise)));
  }
  // Not `raw: info`: its premultiplied flag would treat blue as transparency.
  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: info.channels },
  })
    .jpeg({ quality: Math.round(between(rng, 78, 93)) })
    .toBuffer();
}

/** An item count whose label is clear of the 11% and 30% cut-offs. */
function countFor(target: string, slots: number, rng: Rng): number {
  const allowed = Array.from({ length: slots + 1 }, (_, n) => n).filter((n) => {
    const share = n / slots;
    if (
      Math.abs(share - EMPTY_LEVEL) < MARGIN ||
      Math.abs(share - FULL_LEVEL) < MARGIN
    )
      return false;
    if (target === "Empty") return share < EMPTY_LEVEL;
    if (target === "Low") return share > EMPTY_LEVEL && share <= FULL_LEVEL;
    return share > FULL_LEVEL;
  });
  return pick(rng, allowed);
}

/** Which slots still hold a product: scattered gaps, or one block cleared. */
function stocking(slots: number, count: number, rng: Rng): boolean[] {
  if (rng() < 0.5) {
    const start = Math.floor(rng() * (slots - count + 1));
    return Array.from(
      { length: slots },
      (_, i) => i >= start && i < start + count,
    );
  }
  const order = Array.from({ length: slots }, (_, i) => i).sort(
    () => rng() - 0.5,
  );
  const kept = new Set(order.slice(0, count));
  return Array.from({ length: slots }, (_, i) => kept.has(i));
}

export async function generate(folder: string, seed = SEED): Promise<Manifest> {
  const rng = random(seed);
  const sets: Manifest["sets"] = [];
  for (let s = 0; s < SETS; s++) {
    const d = design(rng),
      name = `set-${s + 1}`;
    await mkdir(join(folder, name), { recursive: true });
    const save = async (file: string, present: boolean[][]) =>
      writeFile(
        join(folder, name, file),
        await photograph(svg(d, present), rng),
      );
    await save(
      "empty.jpg",
      d.rows.map((row) => Array(row.slots).fill(false)),
    );
    await save(
      "full.jpg",
      d.rows.map((row) => Array(row.slots).fill(true)),
    );
    const frames: Manifest["sets"][number]["frames"] = [];
    for (let f = 0; f < FRAMES_PER_SET; f++) {
      const targets = d.rows.map(() => pick(rng, ["Empty", "Low", "Full"]));
      const counts = d.rows.map((row, r) =>
        countFor(targets[r], row.slots, rng),
      );
      const file = `${String(f + 1).padStart(2, "0")}.jpg`;
      await save(
        file,
        d.rows.map((row, r) => stocking(row.slots, counts[r], rng)),
      );
      frames.push({
        file: `${name}/${file}`,
        items: Object.fromEntries(
          d.rows.map((row, r) => [row.name, counts[r]]),
        ),
      });
    }
    sets.push({
      name,
      reference: `${name}/empty.jpg`,
      stocked: `${name}/full.jpg`,
      zones: d.rows.map((row) => ({
        name: row.name,
        roi: {
          x: (d.left + 4) / WIDTH,
          y: (row.top + 4) / HEIGHT,
          width: (d.right - d.left - 8) / WIDTH,
          height: (row.height - 8) / HEIGHT,
        },
        items_full: row.slots,
      })),
      frames,
    });
  }
  const manifest = parseManifest({ sets });
  await writeFile(
    join(folder, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );
  return manifest;
}

async function main() {
  const out = process.argv.indexOf("--out");
  const folder =
    out > 0
      ? process.argv[out + 1]
      : await mkdtemp(join(tmpdir(), "shelfsense-sim-"));
  try {
    const seedAt = process.argv.indexOf("--seed");
    const seed = seedAt > 0 ? Number(process.argv[seedAt + 1]) : SEED;
    const manifest = await generate(folder, seed);
    const result = await evaluate(manifest, folder);
    for (const miss of result.misses)
      console.log(
        `wrong  ${miss.where}: expected ${miss.expected}, got ${miss.predicted} (${miss.detail})`,
      );
    console.log(
      "\nConfusion matrix (rows: generated count, columns: detector)",
    );
    console.table(result.matrix);
    console.log(
      `Simulated accuracy: ${(result.accuracy * 100).toFixed(1)}% (${result.correct}/${result.total} zones, ${result.images} photos, ${result.sets} setups). Target: ${TARGET * 100}%.`,
    );
    const problems = [
      ...shortfalls(result),
      ...(result.accuracy < TARGET ? ["accuracy is below the target"] : []),
    ];
    for (const problem of problems) console.error(`FAIL: ${problem}`);
    if (problems.length) process.exitCode = 1;
  } finally {
    if (out < 0) await rm(folder, { recursive: true, force: true });
  }
}

if (process.argv[1]?.endsWith("simulate-retail.ts"))
  main().catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
