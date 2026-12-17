/**
 * Undoes small camera movement between the reference and a new photo. Without it every
 * shelf edge that shifts a few pixels differs from the reference and counts as stock.
 * Pure; no OpenCV.
 */
import type { RGB } from "./shelf-analysis";

/** Maps a point of the reference (fractions of the frame) to the same point in the photo. */
interface Shift {
  scale: number;
  dx: number;
  dy: number;
}
const IDENTITY: Shift = { scale: 1, dx: 0, dy: 0 };

const SIZE = 256;
const MAX_SHIFT = 0.03;
const MAX_ZOOM = 0.02;
const TILE = 8;
/** Mean gradient below which a reference tile is blank wall, which matches at any offset. */
const MIN_TILE_DETAIL = 6;
/** Stock changes much of a frame, so only the best-matching tiles judge a candidate. */
const TRUSTED_TILES = 0.5;

type Gray = { data: Float32Array; width: number; height: number };

function edges(image: RGB, width: number, height: number): Gray {
  const gray = new Float32Array(width * height);
  const sx = image.width / width,
    sy = image.height / height;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0,
        count = 0;
      for (let py = Math.floor(y * sy); py < (y + 1) * sy; py++)
        for (let px = Math.floor(x * sx); px < (x + 1) * sx; px++) {
          const j = (py * image.width + px) * 3;
          sum +=
            0.299 * image.data[j] +
            0.587 * image.data[j + 1] +
            0.114 * image.data[j + 2];
          count++;
        }
      gray[y * width + x] = count ? sum / count : 0;
    }
  // Gradient magnitude ignores overall brightness, which may differ between photos.
  const data = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      data[p] =
        Math.abs(gray[p + 1] - gray[p - 1]) +
        Math.abs(gray[p + width] - gray[p - width]);
    }
  return { data, width, height };
}

function hasDetail(reference: Gray, tx: number, ty: number): boolean {
  let sum = 0;
  for (let y = ty; y < ty + TILE; y++)
    for (let x = tx; x < tx + TILE; x++)
      sum += reference.data[y * reference.width + x];
  return sum >= MIN_TILE_DETAIL * TILE * TILE;
}

function cost(reference: Gray, current: Gray, shift: Shift): number {
  const { width, height } = reference;
  const margin = Math.ceil((MAX_SHIFT + MAX_ZOOM) * Math.max(width, height));
  const tiles: number[] = [];
  for (let ty = margin; ty + TILE <= height - margin; ty += TILE)
    for (let tx = margin; tx + TILE <= width - margin; tx += TILE) {
      if (!hasDetail(reference, tx, ty)) continue;
      let sum = 0;
      for (let y = ty; y < ty + TILE; y++)
        for (let x = tx; x < tx + TILE; x++) {
          const fx = ((x / width - 0.5) * shift.scale + 0.5 + shift.dx) * width,
            fy = ((y / height - 0.5) * shift.scale + 0.5 + shift.dy) * height,
            x0 = Math.floor(fx),
            y0 = Math.floor(fy),
            u = fx - x0,
            v = fy - y0,
            p = y0 * width + x0,
            d = current.data;
          const value =
            (d[p] * (1 - u) + d[p + 1] * u) * (1 - v) +
            (d[p + width] * (1 - u) + d[p + width + 1] * u) * v;
          sum += Math.abs(value - reference.data[y * width + x]);
        }
      tiles.push(sum);
    }
  if (!tiles.length) return Infinity;
  tiles.sort((a, b) => a - b);
  const kept = Math.max(1, Math.floor(tiles.length * TRUSTED_TILES));
  let total = 0;
  for (let i = 0; i < kept; i++) total += tiles[i];
  return total / (kept * TILE * TILE);
}

function steps(centre: number, radius: number, step: number): number[] {
  const n = Math.round(radius / step);
  return Array.from({ length: 2 * n + 1 }, (_, i) => centre + (i - n) * step);
}

function search(
  reference: Gray,
  current: Gray,
  start: Shift,
  zoom: { radius: number; step: number },
  move: { radius: number; step: number },
): { shift: Shift; cost: number } {
  let best = { shift: start, cost: cost(reference, current, start) };
  for (const scale of steps(start.scale, zoom.radius, zoom.step))
    for (const dx of steps(start.dx, move.radius, move.step))
      for (const dy of steps(start.dy, move.radius, move.step)) {
        const shift = { scale, dx, dy };
        const value = cost(reference, current, shift);
        if (value < best.cost) best = { shift, cost: value };
      }
  return best;
}

export function estimateShift(reference: RGB, current: RGB): Shift {
  const long = Math.max(reference.width, reference.height);
  const at = (size: number) => {
    const width = Math.round((reference.width * size) / long),
      height = Math.round((reference.height * size) / long);
    return [edges(reference, width, height), edges(current, width, height)];
  };
  const [coarseRef, coarseCur] = at(SIZE / 2);
  const coarse = search(
    coarseRef,
    coarseCur,
    IDENTITY,
    { radius: MAX_ZOOM, step: 0.01 },
    { radius: MAX_SHIFT, step: 2 / SIZE },
  );
  const [fineRef, fineCur] = at(SIZE * 2);
  const fine = search(
    fineRef,
    fineCur,
    coarse.shift,
    { radius: 0.005, step: 0.0025 },
    { radius: 2 / SIZE, step: 0.5 / SIZE },
  );
  const unmoved = cost(fineRef, fineCur, IDENTITY);
  return fine.cost < unmoved ? fine.shift : IDENTITY;
}

const aligned = new WeakMap<RGB, WeakMap<RGB, RGB>>();

/**
 * Returns the photo resampled into the reference's framing, or the photo itself.
 * Cached per pair of images, because every zone of a shelf checks the same two.
 */
export function alignToReference(reference: RGB, current: RGB): RGB {
  const known = aligned.get(reference) ?? new WeakMap<RGB, RGB>();
  aligned.set(reference, known);
  const result = known.get(current) ?? resample(reference, current);
  known.set(current, result);
  return result;
}

function resample(reference: RGB, current: RGB): RGB {
  const { scale, dx, dy } = estimateShift(reference, current);
  if (scale === 1 && dx === 0 && dy === 0) return current;
  const { width, height } = current;
  const out = Buffer.allocUnsafe(current.data.length);
  const clamp = (value: number, max: number) =>
    Math.min(max, Math.max(0, value));
  for (let y = 0; y < height; y++) {
    const fy = clamp(
        ((y / height - 0.5) * scale + 0.5 + dy) * height,
        height - 1.001,
      ),
      y0 = Math.floor(fy),
      v = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = clamp(
          ((x / width - 0.5) * scale + 0.5 + dx) * width,
          width - 1.001,
        ),
        x0 = Math.floor(fx),
        u = fx - x0,
        p = (y0 * width + x0) * 3,
        q = p + width * 3,
        d = current.data;
      for (let c = 0; c < 3; c++)
        out[(y * width + x) * 3 + c] = Math.round(
          (d[p + c] * (1 - u) + d[p + 3 + c] * u) * (1 - v) +
            (d[q + c] * (1 - u) + d[q + 3 + c] * u) * v,
        );
    }
  }
  return { data: out, width, height };
}
