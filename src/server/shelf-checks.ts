/** Analyses one photo against every zone of a shelf and publishes the results atomically. */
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
import { writeAsset, cleanup } from "./storage";
import {
  detect,
  comparePlacement,
  ALGORITHM_VERSION,
  type RGB,
  type Detection,
} from "./shelf-analysis";
import type { ROI } from "./validation";
import { loadReference } from "./reference-images";
import { storedPhoto } from "./stored-photo";
import {
  getShelf,
  zonesOf,
  activeAlert,
  isStaleCalibration,
  STALE_CALIBRATION_MESSAGE,
} from "./shelves";
import {
  HttpError,
  settingsSchema,
  roiSchema,
  placementSchema,
} from "./validation";
import { timed } from "./timing";
import { percentOfFull } from "./stocked-thresholds";
import type { AlertEvent } from "./notify";

/** What changed for staff: a new alert, or one that went from Low to Empty. */
type AlertChange = "opened" | "worsened" | null;

async function updateAlert(analysis: Row, c: Connection): Promise<AlertChange> {
  const alert = await activeAlert(analysis.zone_id, c);
  if (analysis.classification === "Full") {
    if (alert)
      await update(
        "alerts",
        alert.id,
        {
          state: "Resolved",
          resolution_reason: "Verified full",
          resolved_at: analysis.created_at,
        },
        c,
      );
    return null;
  }
  if (alert) {
    await update(
      "alerts",
      alert.id,
      {
        analysis_id: analysis.id,
        severity: analysis.classification,
        last_detected_at: analysis.created_at,
      },
      c,
    );
    return alert.severity === "Low" && analysis.classification === "Empty"
      ? "worsened"
      : null;
  }
  await insert(
    "alerts",
    {
      id: randomUUID(),
      shelf_id: analysis.shelf_id,
      zone_id: analysis.zone_id,
      analysis_id: analysis.id,
      severity: analysis.classification,
      state: "Open",
      first_detected_at: analysis.created_at,
      last_detected_at: analysis.created_at,
    },
    c,
  );
  return "opened";
}

export type AnalysisOptions = {
  demo?: boolean;
  stockOnly?: boolean;
  saveEvidence?: boolean;
  timestamp?: Date;
  digest?: string;
  expectedVersion?: number;
  beforePublish?: () => Promise<void>;
};

type ZoneResult = {
  zone: Row;
  result: Detection;
  placement: Awaited<ReturnType<typeof comparePlacement>> | null;
};

const unmeasured = (outcome: string, warning: string): Detection => ({
  outcome,
  classification: null,
  occupancy_ratio: null,
  warnings: [warning],
  duration_ms: 0,
});

async function measureZone(
  shelf: Row,
  zone: Row,
  zones: Row[],
  image: RGB,
  options: AnalysisOptions,
): Promise<ZoneResult> {
  const settings = settingsSchema.parse(zone.settings);
  if (isStaleCalibration(settings))
    return {
      zone,
      result: unmeasured("Needs setup", STALE_CALIBRATION_MESSAGE),
      placement: null,
    };
  if (!shelf.reference_image_id || !zone.roi)
    return {
      zone,
      result: unmeasured(
        "Needs setup",
        "Upload an empty reference and select an ROI first.",
      ),
      placement: null,
    };
  const roi = roiSchema.parse(zone.roi);
  const exclude = zones.flatMap((z) => (z.roi ? [roiSchema.parse(z.roi)] : []));
  const reference = await timed("load-reference", () =>
    loadReference(shelf.reference_image_id),
  );
  const result = await timed("detect", () =>
    detect(reference, image, roi, settings, {
      overlay: keepsEvidence(options),
      exclude,
    }),
  );
  if (!shelf.placement_reference_image_id || options.stockOnly)
    return { zone, result, placement: null };
  const start = performance.now();
  const placement = await comparePlacement(
    reference,
    await loadReference(shelf.placement_reference_image_id),
    image,
    roi,
    settings,
    placementSchema.parse(shelf.placement_settings),
    result,
    exclude,
  );
  return {
    zone,
    result: {
      ...result,
      duration_ms: result.duration_ms + performance.now() - start,
    },
    placement,
  };
}

const keepsEvidence = (options: AnalysisOptions) =>
  !options.stockOnly && options.saveEvidence !== false;

async function measureZones(
  shelf: Row,
  zones: Row[],
  image: RGB,
  options: AnalysisOptions,
): Promise<ZoneResult[]> {
  // Whole-photo problems (framing, overall lighting) fail every zone by themselves;
  // a problem confined to one zone must not discard the other zones' readings.
  const measured: ZoneResult[] = [];
  // One zone at a time: each detection holds several full-size buffers.
  for (const zone of zones)
    measured.push(await measureZone(shelf, zone, zones, image, options));
  return measured;
}

/** What the shelf shows as its latest problem, naming zones only when they differ. */
function shelfError(measured: ZoneResult[]) {
  const texts = measured.map((m) => m.result.warnings.join("; "));
  if (measured.length === 1 || new Set(texts).size === 1)
    return texts[0] || null;
  return (
    measured
      .flatMap((m, i) => (texts[i] ? [`${m.zone.name}: ${texts[i]}`] : []))
      .join("; ") || null
  );
}

type Asset = Awaited<ReturnType<typeof writeAsset>>;
type Evidence = { overlay: Asset | null; mask: Asset | null };

const areas = (measured: ZoneResult[]) =>
  measured.map(({ zone, result }) => ({
    roi: zone.roi ? roiSchema.parse(zone.roi) : null,
    readable: result.outcome === "Valid",
  }));

/** Writes what is kept of the photo and each zone's generated images. */
async function writeAssets(
  shelfId: string,
  image: RGB,
  measured: ZoneResult[],
  options: AnalysisOptions,
  keys: string[],
) {
  const demo = options.demo ?? false;
  // Which pixels may be kept depends on the results, so this follows detection.
  const zones = areas(measured);
  const kept = storedPhoto(image, zones);
  const write = (picture: RGB | undefined, role: string) =>
    picture ? writeAsset(shelfId, picture, role, demo, keys) : null;
  // allSettled so every in-flight write registers its key before cleanup.
  const settled = await Promise.allSettled([
    timed("write-input", () =>
      writeAsset(shelfId, kept.image, "Input", demo, keys),
    ),
    ...measured.flatMap(({ result }) => [
      write(
        keepsEvidence(options) && result.overlay
          ? storedPhoto(result.overlay, zones).image
          : undefined,
        "Overlay",
      ),
      // The mask is kept for every reading: comparing photos needs it.
      write(result.mask, "Mask"),
    ]),
  ]);
  const failed = settled.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  const [input, ...values] = settled.map(
    (r) => (r as PromiseFulfilledResult<Asset | null>).value,
  );
  return {
    input: input!,
    crop: kept.crop,
    evidence: measured.map(
      (_, i): Evidence => ({ overlay: values[i * 2], mask: values[i * 2 + 1] }),
    ),
  };
}

async function findReceipt(
  shelfId: string,
  version: number,
  digest: string | undefined,
  c?: Connection,
) {
  if (!digest) return null;
  const [row] = await query(
    "SELECT analysis_id FROM ingestion_receipts WHERE shelf_id=$1 AND calibration_version=$2 AND digest=$3",
    [shelfId, version, digest],
    c,
  );
  return row ? (row.analysis_id as string) : null;
}

async function insertZoneAnalysis(
  shelf: Row,
  item: ZoneResult,
  input: Asset,
  evidence: Evidence,
  crop: ROI,
  createdAt: Date,
  c: Connection,
): Promise<{ id: string; change: AlertChange }> {
  for (const asset of [evidence.overlay, evidence.mask])
    if (asset) await insert("image_assets", asset, c);
  const { result } = item;
  const analysis = await insert(
    "analyses",
    {
      id: randomUUID(),
      shelf_id: shelf.id,
      zone_id: item.zone.id,
      input_image_id: input.id,
      reference_image_id: shelf.reference_image_id,
      placement_reference_image_id: shelf.placement_reference_image_id,
      placement_result: item.placement,
      overlay_image_id: evidence.overlay?.id ?? null,
      mask_image_id: evidence.mask?.id ?? null,
      outcome: result.outcome,
      classification: result.classification,
      occupancy_ratio: result.occupancy_ratio,
      warnings: result.warnings,
      algorithm_version: ALGORITHM_VERSION,
      calibration_version: shelf.calibration_version,
      snapshot: {
        roi: item.zone.roi,
        /** The part of the original photo that was stored, in fractions of it. */
        photo_crop: crop,
        settings: item.zone.settings,
        placement_settings: shelf.placement_reference_image_id
          ? shelf.placement_settings
          : null,
      },
      duration_ms: result.duration_ms,
      created_at: createdAt,
    },
    c,
  );
  let change: AlertChange = null;
  if (result.outcome === "Valid") {
    await update(
      "zones",
      item.zone.id,
      { latest_valid_analysis_id: analysis.id, updated_at: new Date() },
      c,
    );
    change = await updateAlert(analysis, c);
  }
  return { id: analysis.id as string, change };
}

function alertEvent(shelf: Row, zones: Row[], item: ZoneResult): AlertEvent {
  return {
    shelfId: shelf.id,
    title: zones.length > 1 ? `${shelf.name} · ${item.zone.name}` : shelf.name,
    severity: item.result.classification as "Low" | "Empty",
    percentOfFull: percentOfFull(
      item.result.occupancy_ratio,
      settingsSchema.parse(item.zone.settings).stocked_coverage,
    ),
  };
}

/**
 * Problems staff have not been told about yet: the first unreadable photo after a
 * good one, and zones that just started looking misplaced. Call before publishing.
 */
async function issueEvents(
  shelf: Row,
  zones: Row[],
  measured: ZoneResult[],
  c: Connection,
): Promise<AlertEvent[]> {
  const events: AlertEvent[] = [];
  const unreadable = measured.some((m) => m.result.outcome !== "Valid");
  if (unreadable && !shelf.last_error)
    events.push({
      shelfId: shelf.id,
      title: shelf.name,
      issue: "the latest photo could not be checked",
    });
  for (const item of measured) {
    if (item.placement?.status !== "Placement review") continue;
    const [previous] = await query(
      "SELECT a.placement_result FROM analyses a JOIN zones z ON z.latest_valid_analysis_id=a.id WHERE z.id=$1",
      [item.zone.id],
      c,
    );
    if (previous?.placement_result?.status === "Placement review") continue;
    events.push({
      shelfId: shelf.id,
      title:
        zones.length > 1 ? `${shelf.name} · ${item.zone.name}` : shelf.name,
      issue: "possible misplaced items",
    });
  }
  return events;
}

export async function analyze(
  id: string,
  image: RGB,
  options: AnalysisOptions = {},
): Promise<string> {
  return (await analyzeWithStatus(id, image, options)).id;
}

/**
 * Same as analyze, also reporting when a prior identical photo was reused.
 * The returned id is the first zone's analysis; the other zones share its input photo.
 */
export async function analyzeWithStatus(
  id: string,
  image: RGB,
  options: AnalysisOptions = {},
): Promise<{ id: string; duplicate: boolean; alerts: AlertEvent[] }> {
  const shelf = await getShelf(id),
    version = shelf.calibration_version;
  if (
    options.expectedVersion !== undefined &&
    options.expectedVersion !== version
  )
    throw new HttpError(409, "Calibration changed; retry the monitored image.");
  const existing = await findReceipt(id, version, options.digest);
  if (existing) return { id: existing, duplicate: true, alerts: [] };
  const zones = await zonesOf(id);
  const keys: string[] = [];
  try {
    const measured = await measureZones(shelf, zones, image, options);
    const { input, crop, evidence } = await writeAssets(
      id,
      image,
      measured,
      options,
      keys,
    );
    await options.beforePublish?.();
    const published = await timed("publish-tx", () =>
      transaction(async (c) => {
        const locked = await getShelf(id, c, true);
        if (locked.calibration_version !== version)
          throw new HttpError(
            409,
            "Calibration changed during processing. Submit a new image.",
          );
        const duplicate = await findReceipt(id, version, options.digest, c);
        if (duplicate) return { id: duplicate, duplicate: true, alerts: [] };
        await insert("image_assets", input, c);
        const createdAt = options.timestamp ?? new Date();
        const ids: string[] = [];
        const alerts = await issueEvents(locked, zones, measured, c);
        for (const [i, item] of measured.entries()) {
          const saved = await insertZoneAnalysis(
            shelf,
            item,
            input,
            evidence[i],
            crop,
            createdAt,
            c,
          );
          ids.push(saved.id);
          if (saved.change) alerts.push(alertEvent(shelf, zones, item));
        }
        if (options.digest)
          await insert(
            "ingestion_receipts",
            {
              shelf_id: id,
              calibration_version: version,
              digest: options.digest,
              analysis_id: ids[0],
            },
            c,
          );
        await update(
          "shelves",
          id,
          {
            last_attempt_at: createdAt,
            last_error: shelfError(measured),
            updated_at: new Date(),
          },
          c,
        );
        return { id: ids[0], duplicate: false, alerts };
      }),
    );
    if (published.duplicate) await cleanup(keys);
    return published;
  } catch (e) {
    await cleanup(keys);
    throw e;
  }
}
