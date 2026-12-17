/** Turns two stock masks of the same zone into a red/green change overlay. Pure. */

type Colour = readonly [number, number, number, number];
export const GONE: Colour = [220, 38, 38, 150];
export const ADDED: Colour = [22, 163, 74, 150];

/** Changes thinner than 2 * RADIUS + 1 pixels are edge jitter from a slight camera wobble. */
const RADIUS = 2;

/** One pass of a square min or max filter along one axis; pixels outside are ignored. */
function filterAxis(
  input: Uint8Array,
  width: number,
  height: number,
  horizontal: boolean,
  erode: boolean,
) {
  const out = new Uint8Array(input.length);
  const limit = horizontal ? width : height;
  const stride = horizontal ? 1 : width;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * width + x,
        position = horizontal ? x : y;
      let value = erode ? 1 : 0;
      for (let d = -RADIUS; d <= RADIUS; d++) {
        if (position + d < 0 || position + d >= limit) continue;
        const sample = input[at + d * stride];
        value = erode ? value & sample : value | sample;
      }
      out[at] = value;
    }
  return out;
}

function open(input: Uint8Array, width: number, height: number) {
  const morph = (data: Uint8Array, erode: boolean) =>
    filterAxis(
      filterAxis(data, width, height, true, erode),
      width,
      height,
      false,
      erode,
    );
  return morph(morph(input, true), false);
}

/** RGBA pixels: red where stock was and no longer is, green where it is new. */
export function diffMasks(
  before: Uint8Array,
  after: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const only = (a: Uint8Array, b: Uint8Array) =>
    open(
      Uint8Array.from(a, (value, i) => (value && !b[i] ? 1 : 0)),
      width,
      height,
    );
  const gone = only(before, after),
    added = only(after, before);
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < gone.length; i++)
    if (gone[i]) out.set(GONE, i * 4);
    else if (added[i]) out.set(ADDED, i * 4);
  return out;
}
