/**
 * Where products belong in a zone: the pixels that differ between the empty and the fully
 * stocked photo. Anything that appears elsewhere (shoes on the floor, a passing trolley)
 * is not stock.
 */
import sharp from "sharp";

type Mask = { data: Uint8Array; width: number; height: number };

export async function encodeArea(mask: Mask): Promise<string> {
  const png = await sharp(mask.data, {
    raw: { width: mask.width, height: mask.height, channels: 1 },
  })
    .toColourspace("b-w")
    .png()
    .toBuffer();
  return png.toString("base64");
}

/** Null when the saved area was measured at a different size and cannot be applied. */
export async function decodeArea(
  encoded: string,
  width: number,
  height: number,
): Promise<Uint8Array | null> {
  const { data, info } = await sharp(Buffer.from(encoded, "base64"))
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });
  return info.width === width && info.height === height ? data : null;
}
