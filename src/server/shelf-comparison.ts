/** Compares a checked photo with each zone's previous valid reading under the same setup. */
import "server-only";
import sharp from "sharp";
import { query, type Row } from "./database";
import { readImage } from "./storage";
import { diffMasks } from "./mask-diff";
import { itemBoxes, type Detail } from "./item-boxes";
import { loadReference } from "./reference-images";
import type { ROI } from "./validation";
import { getShelf } from "./shelves";
import { percentOfFull } from "./stocked-thresholds";
import { HttpError, roiSchema } from "./validation";
import { z } from "zod";

/** Boxes marked by hand on a sample shelf's reading, in fractions of its zone. */
const markedBoxes = z.array(roiSchema);

const NO_EARLIER_PHOTO = "No earlier photo with this setup to compare yet.";
const ZONE_NOT_CHECKED = "This zone could not be checked in this photo.";

const photo = (id: string, createdAt: unknown) => ({
  id,
  url: `/media/${id}.png`,
  created_at: new Date(createdAt as string).toISOString(),
});

/** The zone's rectangle within the stored photo, which is a crop of the original. */
function roiInStoredPhoto(analysis: Row) {
  const roi = analysis.snapshot?.roi;
  if (!roi) return null;
  // Photos stored before cropping was introduced are the whole original.
  const crop = analysis.snapshot.photo_crop ?? {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  };
  return {
    x: (roi.x - crop.x) / crop.width,
    y: (roi.y - crop.y) / crop.height,
    width: roi.width / crop.width,
    height: roi.height / crop.height,
  };
}

const reading = (analysis: Row) => ({
  classification: analysis.classification as string,
  percent_of_full: percentOfFull(
    analysis.occupancy_ratio,
    analysis.snapshot?.settings?.stocked_coverage,
  ),
});

async function previousReading(analysis: Row) {
  const [row] = await query(
    `SELECT * FROM analyses
     WHERE zone_id=$1 AND calibration_version=$2 AND outcome='Valid' AND created_at<$3
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [analysis.zone_id, analysis.calibration_version, analysis.created_at],
  );
  return row ?? null;
}

async function zoneComparison(analysis: Row) {
  const base = {
    zone_id: analysis.zone_id as string,
    name: analysis.zone_name as string,
    roi: roiInStoredPhoto(analysis),
  };
  if (analysis.outcome !== "Valid")
    return {
      ...base,
      reason: ZONE_NOT_CHECKED,
      after: null,
      before: null,
      overlay_url: null,
    };
  const previous = await previousReading(analysis);
  if (!previous)
    return {
      ...base,
      reason: NO_EARLIER_PHOTO,
      after: reading(analysis),
      before: null,
      overlay_url: null,
    };
  return {
    ...base,
    reason: null,
    after: reading(analysis),
    before: {
      ...reading(previous),
      photo: photo(previous.input_image_id, previous.created_at),
    },
    overlay_url:
      analysis.mask_image_id && previous.mask_image_id
        ? `/api/shelves/${analysis.shelf_id}/diff?analysis=${analysis.id}`
        : null,
  };
}

async function latestReadablePhoto(shelf: Row) {
  const [row] = await query(
    `SELECT input_image_id FROM analyses
     WHERE shelf_id=$1 AND calibration_version=$2 AND outcome='Valid'
     ORDER BY created_at DESC LIMIT 1`,
    [shelf.id, shelf.calibration_version],
  );
  return (row?.input_image_id as string | undefined) ?? null;
}

/** The comparison for one photo of a shelf; without `photoId`, its latest readable photo. */
export async function compareShelfPhoto(
  shelfId: string,
  photoId: string | null,
) {
  const shelf = await getShelf(shelfId);
  const id = photoId ?? (await latestReadablePhoto(shelf));
  if (!id) return { photo: null, zones: [] };
  const analyses = await query(
    `SELECT a.*, z.name AS zone_name FROM analyses a JOIN zones z ON z.id=a.zone_id
     WHERE a.shelf_id=$1 AND a.input_image_id=$2 ORDER BY z.position, z.created_at`,
    [shelfId, id],
  );
  if (!analyses.length) throw new HttpError(404, "Photo not found.");
  return {
    photo: photo(id, analyses[0].created_at),
    zones: await Promise.all(analyses.map(zoneComparison)),
  };
}

async function loadMask(assetId: string) {
  const [asset] = await query(
    "SELECT storage_key FROM image_assets WHERE id=$1",
    [assetId],
  );
  if (!asset) throw new HttpError(404, "Image not found.");
  return sharp(await readImage(asset.storage_key))
    .extractChannel(0)
    .raw()
    .toBuffer({ resolveWithObject: true });
}

/** A transparent PNG the size of the zone's mask, marking what changed since its previous reading. */
export async function renderZoneDiff(
  shelfId: string,
  analysisId: string,
): Promise<Buffer> {
  const [analysis] = await query(
    "SELECT * FROM analyses WHERE id=$1 AND shelf_id=$2 AND outcome='Valid'",
    [analysisId, shelfId],
  );
  const previous = analysis ? await previousReading(analysis) : null;
  if (!analysis?.mask_image_id || !previous?.mask_image_id)
    throw new HttpError(404, "Comparison not found.");
  const [before, after] = await Promise.all([
    loadMask(previous.mask_image_id),
    loadMask(analysis.mask_image_id),
  ]);
  const { width, height } = after.info;
  if (before.info.width !== width || before.info.height !== height)
    throw new HttpError(404, "Comparison not found.");
  return sharp(diffMasks(before.data, after.data, width, height), {
    raw: { width, height, channels: 4 },
  })
    .png()
    .toBuffer();
}

async function greyscale(
  image: Buffer | { data: Buffer; width: number; height: number },
  area: ROI,
  size: { width: number; height: number },
) {
  const source = Buffer.isBuffer(image)
    ? sharp(image)
    : sharp(image.data, {
        raw: { width: image.width, height: image.height, channels: 3 },
      });
  const { width, height } = Buffer.isBuffer(image)
    ? await sharp(image).metadata()
    : image;
  const left = Math.min(width - 1, Math.max(0, Math.round(area.x * width))),
    top = Math.min(height - 1, Math.max(0, Math.round(area.y * height)));
  return source
    .extract({
      left,
      top,
      width: Math.max(
        1,
        Math.min(width - left, Math.round(area.width * width)),
      ),
      height: Math.max(
        1,
        Math.min(height - top, Math.round(area.height * height)),
      ),
    })
    .resize(size.width, size.height, { fit: "fill" })
    .greyscale()
    .blur(0.8)
    .extractChannel(0)
    .raw()
    .toBuffer();
}

/** The zone as the empty shelf and as the checked photo show it, at the mask's size. */
async function zoneDetail(
  analysis: Row,
  roi: ROI,
  size: { width: number; height: number },
): Promise<Detail | undefined> {
  if (!analysis.reference_image_id) return undefined;
  const [asset] = await query(
    "SELECT storage_key FROM image_assets WHERE id=$1",
    [analysis.input_image_id],
  );
  if (!asset) return undefined;
  const [empty, photo] = await Promise.all([
    loadReference(analysis.reference_image_id).then((reference) =>
      greyscale(reference, analysis.snapshot.roi, size),
    ),
    readImage(asset.storage_key).then((bytes) => greyscale(bytes, roi, size)),
  ]);
  return { empty, photo };
}

/** What the detector found in a zone, as boxes in fractions of the zone. */
async function maskBoxes(analysis: Row, roi: ROI) {
  if (!analysis.mask_image_id) return [];
  const { data, info } = await loadMask(analysis.mask_image_id);
  const detail = await zoneDetail(analysis, roi, info);
  return itemBoxes(data, info.width, info.height, detail);
}

/**
 * Where stock was detected in the shelf's latest readable photo, as rectangles in
 * fractions of that stored photo. Sample shelves carry boxes marked by hand.
 */
export async function detectedItems(shelfId: string) {
  const shelf = await getShelf(shelfId);
  const id = await latestReadablePhoto(shelf);
  if (!id) return { photo_id: null, boxes: [], marked_by_hand: false };
  const analyses = await query(
    "SELECT * FROM analyses WHERE shelf_id=$1 AND input_image_id=$2 AND outcome='Valid'",
    [shelfId, id],
  );
  const marked = analyses.some((analysis) => analysis.snapshot?.item_boxes);
  const zones = await Promise.all(
    analyses.map(async (analysis) => {
      const roi = roiInStoredPhoto(analysis);
      if (!roi) return [];
      const boxes = analysis.snapshot?.item_boxes
        ? markedBoxes.parse(analysis.snapshot.item_boxes)
        : await maskBoxes(analysis, roi);
      return boxes.map((box) => ({
        x: roi.x + box.x * roi.width,
        y: roi.y + box.y * roi.height,
        width: box.width * roi.width,
        height: box.height * roi.height,
      }));
    }),
  );
  return { photo_id: id, boxes: zones.flat(), marked_by_hand: marked };
}
