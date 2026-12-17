/**
 * What is kept of a check photo. Analysis runs on the full photo in memory; only
 * the monitored zones are stored, so aisles and shoppers around them are not. Pure.
 */
import type { RGB } from "./shelf-analysis";
import type { ROI } from "./validation";

/** Kept around the zones so staff can still see which shelf the photo shows. */
const MARGIN = 0.02;
/** The grey that replaces pixels which must not be kept. */
export const FILL = 128;
const EPSILON = 1e-6;

type ZoneArea = { roi: ROI | null; readable: boolean };
type Box = { left: number; top: number; right: number; bottom: number };

const WHOLE: ROI = { x: 0, y: 0, width: 1, height: 1 };

function pixels(roi: ROI, image: RGB, margin: number): Box {
  const low = (fraction: number, size: number) =>
    Math.max(0, Math.floor((fraction - margin) * size + EPSILON));
  const high = (fraction: number, size: number) =>
    Math.min(size, Math.ceil((fraction + margin) * size - EPSILON));
  return {
    left: low(roi.x, image.width),
    top: low(roi.y, image.height),
    right: high(roi.x + roi.width, image.width),
    bottom: high(roi.y + roi.height, image.height),
  };
}

const union = (a: Box, b: Box): Box => ({
  left: Math.min(a.left, b.left),
  top: Math.min(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
});

function cut(image: RGB, box: Box): RGB {
  const width = box.right - box.left,
    height = box.bottom - box.top;
  const data = Buffer.allocUnsafe(width * height * 3);
  for (let y = 0; y < height; y++) {
    const start = ((box.top + y) * image.width + box.left) * 3;
    image.data.copy(data, y * width * 3, start, start + width * 3);
  }
  return { data, width, height };
}

/** Fills `area` (in original-photo pixels) of a freshly cut image. */
function blank(out: RGB, crop: Box, area: Box) {
  const left = Math.max(area.left, crop.left) - crop.left,
    right = Math.min(area.right, crop.right) - crop.left;
  for (
    let y = Math.max(area.top, crop.top) - crop.top;
    y < Math.min(area.bottom, crop.bottom) - crop.top;
    y++
  )
    out.data.fill(
      FILL,
      (y * out.width + left) * 3,
      (y * out.width + right) * 3,
    );
}

/**
 * The crop around all zones, with every zone that could not be read blanked: a zone
 * is often unreadable because someone is standing in front of it. If no zone could
 * be read, nothing of the photo is kept. `crop` is in fractions of the original.
 */
export function storedPhoto(
  image: RGB,
  zones: readonly ZoneArea[],
): { image: RGB; crop: ROI } {
  const drawn = zones.flatMap((zone) =>
    zone.roi ? [{ roi: zone.roi, readable: zone.readable }] : [],
  );
  const box = drawn.length
    ? drawn.map((zone) => pixels(zone.roi, image, MARGIN)).reduce(union)
    : pixels(WHOLE, image, 0);
  const out = cut(image, box);
  if (!drawn.some((zone) => zone.readable)) out.data.fill(FILL);
  else
    for (const zone of drawn)
      if (!zone.readable) blank(out, box, pixels(zone.roi, image, 0));
  return {
    image: out,
    crop: {
      x: box.left / image.width,
      y: box.top / image.height,
      width: (box.right - box.left) / image.width,
      height: (box.bottom - box.top) / image.height,
    },
  };
}
