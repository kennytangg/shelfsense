/** Rectangles around the separate patches of stock in a zone's mask. Pure. */
import type { ROI } from "./validation";

/** Patches smaller than this share of the zone are noise, not an item. */
const MIN_AREA = 0.004;

/** Boxes in fractions of the mask, largest first. Items that touch share one box. */
export function itemBoxes(
  mask: Uint8Array,
  width: number,
  height: number,
): ROI[] {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const found: { area: number; box: ROI }[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (seen[start] || mask[start] < 128) continue;
    let head = 0,
      tail = 0,
      left = width,
      right = 0,
      top = height,
      bottom = 0;
    queue[tail++] = start;
    seen[start] = 1;
    while (head < tail) {
      const at = queue[head++],
        x = at % width,
        y = (at - x) / width;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx,
            ny = y + dy,
            next = ny * width + nx;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          if (seen[next] || mask[next] < 128) continue;
          seen[next] = 1;
          queue[tail++] = next;
        }
    }
    if (tail < mask.length * MIN_AREA) continue;
    found.push({
      area: tail,
      box: {
        x: left / width,
        y: top / height,
        width: (right - left + 1) / width,
        height: (bottom - top + 1) / height,
      },
    });
  }
  return found.sort((a, b) => b.area - a.area).map((item) => item.box);
}
