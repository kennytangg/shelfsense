/** Rectangles around the separate patches of stock in a zone's mask. Pure. */
import type { ROI } from "./validation";

/** Patches smaller than this share of the zone are noise, not an item. */
const MIN_AREA = 0.004;

/** Greyscale pixels of the empty shelf and the checked photo, both the size of the mask. */
export type Detail = { empty: Uint8Array; photo: Uint8Array };

type Patch = { area: number; box: ROI; edges: number };

/** A shadow is small beside the real stock, and no more detailed than the bare shelf. */
const SHADOW_MAX_BOX = 0.25;
const SHADOW_MAX_EDGES = 1.3;
const SHADOW_MAX_OF_BEST = 0.4;

function edgesAt(gray: Uint8Array, at: number, width: number) {
  return (
    Math.abs((gray[at + 1] ?? gray[at]) - (gray[at - 1] ?? gray[at])) +
    Math.abs((gray[at + width] ?? gray[at]) - (gray[at - width] ?? gray[at]))
  );
}

/** How much more edge detail the photo has than the empty shelf, over these pixels. */
function edgeGain(pixels: Int32Array, width: number, detail?: Detail) {
  if (!detail) return 1;
  let empty = 0,
    photo = 0;
  for (const at of pixels) {
    empty += edgesAt(detail.empty, at, width);
    photo += edgesAt(detail.photo, at, width);
  }
  return photo / Math.max(1, empty);
}

function withoutShadows(patches: readonly Patch[]) {
  const size = (patch: Patch) => patch.box.width * patch.box.height;
  const largest = Math.max(0, ...patches.map(size)),
    best = Math.max(0, ...patches.map((patch) => patch.edges));
  return patches.filter(
    (patch) =>
      size(patch) >= SHADOW_MAX_BOX * largest ||
      patch.edges >= SHADOW_MAX_EDGES ||
      patch.edges >= SHADOW_MAX_OF_BEST * best,
  );
}

/**
 * Boxes in fractions of the mask, largest first. Items that touch share one box.
 * With `detail`, patches that look like shadows on the bare shelf are left out.
 */
export function itemBoxes(
  mask: Uint8Array,
  width: number,
  height: number,
  detail?: Detail,
): ROI[] {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const found: Patch[] = [];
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
      edges: edgeGain(queue.subarray(0, tail), width, detail),
      box: {
        x: left / width,
        y: top / height,
        width: (right - left + 1) / width,
        height: (bottom - top + 1) / height,
      },
    });
  }
  return withoutShadows(found)
    .sort((a, b) => b.area - a.area)
    .map((item) => item.box);
}
