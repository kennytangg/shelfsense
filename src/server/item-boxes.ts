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

/** A connected run of stock pixels: its bounds in mask pixels and the pixels themselves. */
type Piece = {
  pixels: Int32Array;
  left: number;
  right: number;
  top: number;
  bottom: number;
};

function pieces(mask: Uint8Array, width: number, height: number) {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const found: Piece[] = [];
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
    found.push({ pixels: queue.slice(0, tail), left, right, top, bottom });
  }
  return found;
}

/** Slivers this close side by side, as a share of the zone width, can be one item. */
const JOIN_GAP = 0.07;
/** ...if they share at least this much of the shorter one's height (the same shelf row). */
const JOIN_OVERLAP = 0.5;
/** Pieces smaller than this are too small to judge alone; tinier ones are noise. */
const SPECK = 20;

/** Whether two pieces sit side by side on the same row, close enough to be one item. */
function neighbours(a: Piece, b: Piece, gap: number) {
  const apart = Math.max(a.left, b.left) - Math.min(a.right, b.right);
  const shared = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + 1;
  const shorter = Math.min(a.bottom - a.top, b.bottom - b.top) + 1;
  return apart <= gap && shared >= JOIN_OVERLAP * shorter;
}

/**
 * Groups slivers of one item. Stock close to the wall's colour is often found as
 * thin slivers that are each too small to count. Patches big enough to be an item
 * on their own are never merged with each other, so neighbouring items keep
 * separate boxes; a sliver may still join the patch beside it.
 */
function groups(found: readonly Piece[], width: number, minArea: number) {
  const owner = found.map((_, index) => index);
  const root = (i: number): number =>
    owner[i] === i ? i : (owner[i] = root(owner[i]));
  const big = found.map((piece) => piece.pixels.length >= minArea);
  const pairs: [number, number, number][] = [];
  for (let a = 0; a < found.length; a++)
    for (let b = a + 1; b < found.length; b++) {
      if (big[a] && big[b]) continue;
      if (!neighbours(found[a], found[b], JOIN_GAP * width)) continue;
      const apart =
        Math.max(found[a].left, found[b].left) -
        Math.min(found[a].right, found[b].right);
      pairs.push([apart, a, b]);
    }
  pairs.sort((p, q) => p[0] - q[0]);
  for (const [, a, b] of pairs) {
    const ra = root(a),
      rb = root(b);
    if (ra === rb || (big[ra] && big[rb])) continue;
    owner[rb] = ra;
    big[ra] ||= big[rb];
  }
  const byRoot = new Map<number, Piece[]>();
  found.forEach((piece, index) =>
    byRoot.set(root(index), [...(byRoot.get(root(index)) ?? []), piece]),
  );
  return [...byRoot.values()];
}

/**
 * Boxes in fractions of the mask, largest first. Items that touch share one box,
 * and slivers of one item side by side on a row are joined.
 * With `detail`, patches that look like shadows on the bare shelf are left out.
 */
export function itemBoxes(
  mask: Uint8Array,
  width: number,
  height: number,
  detail?: Detail,
): ROI[] {
  const minArea = mask.length * MIN_AREA;
  const found = pieces(mask, width, height).filter(
    (piece) => piece.pixels.length >= Math.min(SPECK, minArea),
  );
  const patches: Patch[] = groups(found, width, minArea)
    .map((members) => {
      const pixels = new Int32Array(
        members.reduce((sum, piece) => sum + piece.pixels.length, 0),
      );
      members.reduce((at, piece) => {
        pixels.set(piece.pixels, at);
        return at + piece.pixels.length;
      }, 0);
      const left = Math.min(...members.map((piece) => piece.left)),
        right = Math.max(...members.map((piece) => piece.right)),
        top = Math.min(...members.map((piece) => piece.top)),
        bottom = Math.max(...members.map((piece) => piece.bottom));
      return {
        area: pixels.length,
        edges: edgeGain(pixels, width, detail),
        box: {
          x: left / width,
          y: top / height,
          width: (right - left + 1) / width,
          height: (bottom - top + 1) / height,
        },
      };
    })
    .filter((patch) => patch.area >= minArea);
  return withoutShadows(patches)
    .sort((a, b) => b.area - a.area)
    .map((item) => item.box);
}
