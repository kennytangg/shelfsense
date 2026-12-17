/** Calibration of a shelf's zones and of its placement reference photo. */
import "server-only";
import { randomUUID } from "node:crypto";
import {
  query,
  transaction,
  insert,
  update,
  type Connection,
  type Row,
} from "./database";
import { scaleThresholds } from "./stocked-thresholds";
import { writeAsset, cleanup } from "./storage";
import { detect, ALGORITHM_VERSION, type RGB } from "./shelf-analysis";
import { loadReference } from "./reference-images";
import { getShelf, zonesOf } from "./shelves";
import {
  HttpError,
  settingsSchema,
  roiSchema,
  type CalibrationConfig,
  type ROI,
  type Settings,
  type PlacementSettings,
} from "./validation";
import { timed } from "./timing";

type ZonePlan = { id?: string; name: string; roi: ROI };
type CalibratedZone = ZonePlan & { settings: Settings };

function planZones(config: CalibrationConfig, previous: Row[]): ZonePlan[] {
  if (!config.zones)
    return [
      {
        id: previous[0]?.id,
        name: previous[0]?.name ?? "Row 1",
        roi: config.roi!,
      },
    ];
  const known = new Set(previous.map((zone) => zone.id));
  if (config.zones.some((zone) => zone.id && !known.has(zone.id)))
    throw new HttpError(
      422,
      "One of these zones no longer exists. Reload setup and try again.",
    );
  // A new shelf already owns one unconfigured zone; the first new zone takes it over.
  const unused =
    previous.length === 1 && !previous[0].roi ? previous[0].id : undefined;
  return config.zones.map((zone, i) =>
    i === 0 && !zone.id && unused ? { ...zone, id: unused } : zone,
  );
}

const named = (zones: ZonePlan[], zone: ZonePlan, message: string) =>
  zones.length > 1 ? `${zone.name}: ${message}` : message;

async function checkReference(
  image: RGB,
  zones: ZonePlan[],
  settings: Settings,
) {
  for (const zone of zones) {
    const check = await timed("detect", () =>
      detect(image, image, zone.roi, settings, { overlay: false }),
    );
    if (check.outcome !== "Valid")
      throw new HttpError(
        422,
        named(zones, zone, "Reference unusable: " + check.warnings.join("; ")),
      );
  }
}

/** Each zone's settings, scaled to its own share of a fully stocked photo. */
async function stockedZones(
  empty: RGB,
  stocked: RGB,
  zones: ZonePlan[],
  settings: Settings,
): Promise<CalibratedZone[]> {
  const exclude = zones.map((zone) => zone.roi);
  const calibrated: CalibratedZone[] = [];
  for (const zone of zones) {
    const result = await detect(empty, stocked, zone.roi, settings, {
      overlay: false,
      exclude,
    });
    if (result.outcome !== "Valid" || result.occupancy_ratio === null)
      throw new HttpError(
        422,
        named(
          zones,
          zone,
          "Stocked photo unusable: " + result.warnings.join("; "),
        ),
      );
    try {
      calibrated.push({
        ...zone,
        settings: settingsSchema.parse({
          ...settings,
          ...scaleThresholds(result.occupancy_ratio),
          stocked_algorithm: ALGORITHM_VERSION,
        }),
      });
    } catch (e) {
      if (e instanceof HttpError)
        throw new HttpError(e.status, named(zones, zone, e.message));
      throw e;
    }
  }
  return calibrated;
}

const sameRoi = (a: ROI, b: ROI) =>
  (["x", "y", "width", "height"] as const).every(
    (k) => Math.abs(a[k] - b[k]) < 1e-9,
  );

/**
 * Without a stocked photo, previously calibrated thresholds stay only when the
 * reference photo (identical pixels) and every monitored area are unchanged.
 */
async function carriedZones(
  shelf: Row,
  previous: Row[],
  image: RGB,
  zones: ZonePlan[],
  settings: Settings,
): Promise<CalibratedZone[]> {
  const reset = zones.map((zone) => ({ ...zone, settings }));
  if (!shelf.reference_image_id || previous.length !== zones.length)
    return reset;
  const matches = zones.map((zone) =>
    previous.find(
      (old) => old.roi && sameRoi(roiSchema.parse(old.roi), zone.roi),
    ),
  );
  if (matches.some((old) => !old)) return reset;
  const old = await loadReference(shelf.reference_image_id);
  if (
    old.width !== image.width ||
    old.height !== image.height ||
    !old.data.equals(image.data)
  )
    return reset;
  return zones.map((zone, i) => {
    const before = settingsSchema.parse(matches[i]!.settings);
    if (
      before.stocked_coverage === null ||
      before.stocked_algorithm !== ALGORITHM_VERSION
    )
      return { ...zone, settings };
    return {
      ...zone,
      settings: {
        ...settings,
        empty_threshold: before.empty_threshold,
        full_threshold: before.full_threshold,
        stocked_coverage: before.stocked_coverage,
        stocked_algorithm: before.stocked_algorithm,
      },
    };
  });
}

async function saveZones(
  shelfId: string,
  zones: CalibratedZone[],
  c: Connection,
) {
  const now = new Date();
  const kept = new Set(zones.flatMap((zone) => (zone.id ? [zone.id] : [])));
  for (const old of await zonesOf(shelfId, c)) {
    if (kept.has(old.id)) continue;
    await query(
      `UPDATE alerts SET state='Resolved', resolution_reason='Zone removed', resolved_at=$2
       WHERE zone_id=$1 AND state IN ('Open','Acknowledged')`,
      [old.id, now],
      c,
    );
    await update(
      "zones",
      old.id,
      { archived_at: now, latest_valid_analysis_id: null, updated_at: now },
      c,
    );
  }
  for (const [position, zone] of zones.entries()) {
    const values = {
      name: zone.name,
      position,
      roi: zone.roi,
      settings: zone.settings,
      latest_valid_analysis_id: null,
      updated_at: now,
    };
    if (zone.id) await update("zones", zone.id, values, c);
    else
      await insert(
        "zones",
        { id: randomUUID(), shelf_id: shelfId, created_at: now, ...values },
        c,
      );
  }
}

type SetupRole = "Reference" | "PlacementReference";

async function existingSetupAsset(
  id: string,
  uploadId: string | undefined,
  role: SetupRole,
  c?: Connection,
) {
  if (!uploadId) return null;
  const rows = await query(
    "SELECT id FROM image_assets WHERE id=$1 AND shelf_id=$2 AND role=$3",
    [uploadId, id, role],
    c,
  );
  return rows.length ? (rows[0].id as string) : null;
}

async function saveSetupAsset(params: {
  id: string;
  role: SetupRole;
  image: RGB | null;
  reuseAssetId?: string;
  uploadId?: string;
  demo: boolean;
  /** Runs with the shelf locked; returns the shelf columns to change. */
  apply: (assetId: string, locked: Row, c: Connection) => Promise<Row>;
}) {
  const { id, role, image, reuseAssetId, uploadId, demo, apply } = params;
  const existing = await existingSetupAsset(id, uploadId, role);
  if (existing) return existing;
  const keys: string[] = [];
  try {
    const asset = image
      ? await writeAsset(id, image, role, demo, keys, uploadId)
      : null;
    const assetId = asset ? asset.id : reuseAssetId!;
    let duplicate = false;
    await transaction(async (c) => {
      const locked = await getShelf(id, c, true);
      if (await existingSetupAsset(id, uploadId, role, c)) {
        duplicate = true;
        return;
      }
      if (asset) await insert("image_assets", asset, c);
      const changes = await apply(assetId, locked, c);
      await query(
        "UPDATE zones SET latest_valid_analysis_id=NULL WHERE shelf_id=$1",
        [id],
        c,
      );
      await update(
        "shelves",
        id,
        {
          ...changes,
          last_error: null,
          last_attempt_at: null,
          updated_at: new Date(),
        },
        c,
      );
    });
    if (duplicate) await cleanup(keys);
    return assetId;
  } catch (e) {
    await cleanup(keys);
    throw e;
  }
}

export async function calibrate(
  id: string,
  image: RGB | null,
  config: CalibrationConfig,
  demo = false,
  options: {
    uploadId?: string;
    expectedVersion?: number;
    stocked?: RGB;
  } = {},
): Promise<string> {
  const shelf = await getShelf(id);
  const existing = await existingSetupAsset(id, options.uploadId, "Reference");
  if (existing) return existing;
  if (!image && !shelf.reference_image_id)
    throw new HttpError(422, "Choose an empty reference image first.");
  const previous = await zonesOf(id);
  const plan = planZones(config, previous);
  const refImage = image ?? (await loadReference(shelf.reference_image_id));
  await checkReference(refImage, plan, config.settings);
  const zones = options.stocked
    ? await stockedZones(refImage, options.stocked, plan, config.settings)
    : await carriedZones(shelf, previous, refImage, plan, config.settings);
  return saveSetupAsset({
    id,
    role: "Reference",
    image,
    reuseAssetId: image ? undefined : shelf.reference_image_id,
    uploadId: options.uploadId,
    demo,
    apply: async (assetId, locked, c) => {
      // Zones were planned against this version, so any setup saved meanwhile wins.
      if (
        locked.calibration_version !==
        (options.expectedVersion ?? shelf.calibration_version)
      )
        throw new HttpError(409, "Calibration changed; reload setup.");
      await saveZones(id, zones, c);
      return {
        reference_image_id: assetId,
        placement_reference_image_id: null,
        calibration_version: locked.calibration_version + 1,
      };
    },
  });
}

export async function configurePlacement(
  id: string,
  image: RGB,
  settings: PlacementSettings,
  version: number,
  demo = false,
  uploadId?: string,
): Promise<string> {
  const shelf = await getShelf(id);
  const existing = await existingSetupAsset(id, uploadId, "PlacementReference");
  if (existing) return existing;
  if (!shelf.reference_image_id || shelf.calibration_version !== version)
    throw new HttpError(
      409,
      "Save stock calibration first, then reload placement setup.",
    );
  const empty = await loadReference(shelf.reference_image_id);
  const zones = await zonesOf(id);
  const exclude = zones.map((zone) => roiSchema.parse(zone.roi));
  for (const zone of zones) {
    const result = await detect(
      empty,
      image,
      roiSchema.parse(zone.roi),
      settingsSchema.parse(zone.settings),
      { overlay: false, exclude },
    );
    if (result.outcome !== "Valid" || result.classification !== "Full")
      throw new HttpError(
        422,
        "Use a correctly arranged Full shelf photo with matching framing.",
      );
  }
  return saveSetupAsset({
    id,
    role: "PlacementReference",
    image,
    uploadId,
    demo,
    apply: async (assetId, locked) => {
      if (locked.calibration_version !== version)
        throw new HttpError(
          409,
          "Calibration changed; reload placement setup.",
        );
      return {
        placement_reference_image_id: assetId,
        placement_settings: settings,
        calibration_version: version + 1,
      };
    },
  });
}

export async function disablePlacement(id: string) {
  await transaction(async (c) => {
    const s = await getShelf(id, c, true);
    if (!s.placement_reference_image_id) return;
    await query(
      "UPDATE zones SET latest_valid_analysis_id=NULL WHERE shelf_id=$1",
      [id],
      c,
    );
    await update(
      "shelves",
      id,
      {
        placement_reference_image_id: null,
        calibration_version: s.calibration_version + 1,
        last_error: null,
        last_attempt_at: null,
        updated_at: new Date(),
      },
      c,
    );
  });
}
