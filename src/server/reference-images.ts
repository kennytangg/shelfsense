import "server-only";
import { query, type Connection } from "./database";
import { readImage } from "./storage";
import { decode, type RGB } from "./shelf-analysis";
import { HttpError } from "./validation";

const referenceCache = new Map<string, RGB>();
const REFERENCE_CACHE_ENTRIES = 4;
const REFERENCE_CACHE_MAX_BYTES = 16 * 1024 * 1024;
/** Reference assets are immutable, so decoded copies are safe to reuse per instance. */
export async function loadReference(
  assetId: string,
  c?: Connection,
): Promise<RGB> {
  const cached = referenceCache.get(assetId);
  if (cached) return cached;
  const a = (
    await query(
      "SELECT storage_key FROM image_assets WHERE id=$1",
      [assetId],
      c,
    )
  )[0];
  if (!a) throw new HttpError(404, "Reference image not found.");
  const image = await decode(await readImage(a.storage_key), true);
  if (image.data.length <= REFERENCE_CACHE_MAX_BYTES) {
    if (referenceCache.size >= REFERENCE_CACHE_ENTRIES)
      referenceCache.delete(referenceCache.keys().next().value!);
    referenceCache.set(assetId, image);
  }
  return image;
}
