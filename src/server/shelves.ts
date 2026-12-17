/** Shelves and their zones: lookups, API views, creation, deletion and staff actions. */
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
import { cleanup } from "./storage";
import { decode, ALGORITHM_VERSION } from "./shelf-analysis";
import {
  HttpError,
  settingsSchema,
  placementSchema,
  type Settings,
} from "./validation";

export async function activeStore(c?: Connection) {
  const stores = await query(
    "SELECT * FROM stores ORDER BY created_at,id",
    [],
    c,
  );
  if (stores.length > 1)
    throw new HttpError(
      503,
      "Multiple stores found. Ask the operator to select the shared store before continuing.",
    );
  const s = stores[0];
  if (!s)
    throw new HttpError(
      503,
      "Store is not initialized. Run npm run initialize.",
    );
  return s;
}

/**
 * One round trip: the shelf of the single active store, plus the store count so
 * ambiguous ownership is still rejected. Falls back to activeStore() for the
 * precise error when nothing matched. `lock` also serialises work on its zones.
 */
export async function getShelf(id: string, c?: Connection, lock = false) {
  const [row] = await query(
    `SELECT s.*, (SELECT count(*) FROM stores)::int AS store_count FROM shelves s WHERE s.id=$1 AND s.store_id=(SELECT id FROM stores ORDER BY created_at,id LIMIT 1)${lock ? " FOR UPDATE OF s" : ""}`,
    [id],
    c,
  );
  if (!row) {
    await activeStore(c);
    throw new HttpError(404, "Shelf not found.");
  }
  const { store_count: stores, ...shelf } = row;
  if (stores > 1) await activeStore(c);
  return shelf;
}

const inList = (ids: string[]) => ids.map((_, i) => `$${i + 1}`).join(",");

/** The shelf's current zones in display order. Removed (archived) zones are left out. */
export async function zonesOf(shelfId: string, c?: Connection) {
  return query(
    "SELECT * FROM zones WHERE shelf_id=$1 AND archived_at IS NULL ORDER BY position, created_at",
    [shelfId],
    c,
  );
}

/** Thresholds measured by an older detector no longer match the current one. */
export const STALE_CALIBRATION_MESSAGE =
  "Detection was improved. Run setup again with the empty and fully stocked photos.";
export const isStaleCalibration = (s: Settings) =>
  s.stocked_coverage !== null && s.stocked_algorithm !== ALGORITHM_VERSION;

function formatAsset(a: Row) {
  const { storage_key, demo, ...out } = a;
  return { ...out, url: `/media/${a.id}.png` };
}

async function assetsById(
  ids: Iterable<string | null | undefined>,
  c?: Connection,
) {
  const unique = [...new Set([...ids].filter((id): id is string => !!id))];
  const map = new Map<string, Row>();
  if (!unique.length) return map;
  const rows = await query(
    `SELECT * FROM image_assets WHERE id IN (${inList(unique)})`,
    unique,
    c,
  );
  for (const row of rows) map.set(row.id, formatAsset(row));
  return map;
}

function pickAsset(map: Map<string, Row>, id: string | null) {
  if (!id) return null;
  const asset = map.get(id);
  if (!asset) throw new HttpError(404, "Image not found.");
  return asset;
}

function analysisAssetIds(a: Row | null) {
  return a
    ? [
        a.input_image_id,
        a.reference_image_id,
        a.overlay_image_id,
        a.mask_image_id,
        a.placement_reference_image_id,
      ]
    : [];
}

function formatAnalysis(a: Row | null, assets: Map<string, Row>): Row | null {
  if (!a) return null;
  return {
    ...a,
    input: pickAsset(assets, a.input_image_id),
    reference: pickAsset(assets, a.reference_image_id),
    overlay: pickAsset(assets, a.overlay_image_id),
    mask: pickAsset(assets, a.mask_image_id),
    placement_reference: pickAsset(assets, a.placement_reference_image_id),
  };
}

export async function assetOut(id: string | null, c?: Connection) {
  if (!id) return null;
  const a = (await query("SELECT * FROM image_assets WHERE id=$1", [id], c))[0];
  if (!a) throw new HttpError(404, "Image not found.");
  return formatAsset(a);
}

export async function hydrateAnalyses(rows: Row[], c?: Connection) {
  if (!rows.length) return [];
  const assets = await assetsById(rows.flatMap(analysisAssetIds), c);
  return rows.map((row) => formatAnalysis(row, assets)!);
}

export async function analysisOut(
  a: Row | null,
  c?: Connection,
): Promise<Row | null> {
  if (!a) return null;
  return (await hydrateAnalyses([a], c))[0];
}

/** Newest checks of a shelf, one row per zone and photo, including removed zones. */
export async function shelfHistory(shelfId: string, limit: number) {
  return hydrateAnalyses(
    await query(
      `SELECT a.*, z.name AS zone_name FROM analyses a JOIN zones z ON z.id=a.zone_id
       WHERE a.shelf_id=$1 ORDER BY a.created_at DESC, z.position LIMIT $2`,
      [shelfId, limit],
    ),
  );
}

export async function activeAlert(zoneId: string, c?: Connection) {
  return (
    (
      await query(
        "SELECT * FROM alerts WHERE zone_id=$1 AND state IN ('Open','Acknowledged')",
        [zoneId],
        c,
      )
    )[0] ?? null
  );
}

export async function alertOut(a: Row | null, c?: Connection) {
  if (!a) return null;
  const [row] = await query(
    `SELECT s.identifier, s.location, z.name AS zone_name, an.occupancy_ratio
     FROM analyses an JOIN zones z ON z.id=an.zone_id JOIN shelves s ON s.id=an.shelf_id
     WHERE an.id=$1`,
    [a.analysis_id],
    c,
  );
  return { ...a, ...row, recommended_action: "Restock" };
}

export async function listAlerts(storeId: string, state?: string | null) {
  const rows = await query(
    `SELECT a.*, s.name AS shelf_name, s.identifier, s.location, z.name AS zone_name, an.occupancy_ratio
     FROM alerts a
     JOIN shelves s ON s.id=a.shelf_id
     JOIN zones z ON z.id=a.zone_id
     JOIN analyses an ON an.id=a.analysis_id
     WHERE s.store_id=$1${state ? " AND a.state=$2" : ""}
     ORDER BY a.last_detected_at DESC`,
    state ? [storeId, state] : [storeId],
  );
  return rows.map((a) => ({ ...a, recommended_action: "Restock" }));
}

async function loadZoneRecords(shelfIds: string[], c?: Connection) {
  const ids = inList(shelfIds);
  const [zones, latest, alerts] = await Promise.all([
    query(
      `SELECT * FROM zones WHERE shelf_id IN (${ids}) AND archived_at IS NULL ORDER BY position, created_at`,
      shelfIds,
      c,
    ),
    query(
      `SELECT DISTINCT ON (zone_id) * FROM analyses WHERE shelf_id IN (${ids}) ORDER BY zone_id, created_at DESC`,
      shelfIds,
      c,
    ),
    query(
      `SELECT * FROM alerts WHERE shelf_id IN (${ids}) AND state IN ('Open','Acknowledged')`,
      shelfIds,
      c,
    ),
  ]);
  const referenced = [
    ...new Set(
      [
        ...zones.map((z) => z.latest_valid_analysis_id as string | null),
        ...alerts.map((a) => a.analysis_id as string),
      ].filter((id): id is string => !!id),
    ),
  ];
  const others = referenced.length
    ? await query(
        `SELECT * FROM analyses WHERE id IN (${inList(referenced)})`,
        referenced,
        c,
      )
    : [];
  return {
    zones,
    alerts,
    latest,
    analyses: new Map([...latest, ...others].map((a) => [a.id as string, a])),
  };
}

type Records = Awaited<ReturnType<typeof loadZoneRecords>>;

function zoneView(
  shelf: Row,
  zone: Row,
  records: Records,
  assets: Map<string, Row>,
) {
  let current = zone.latest_valid_analysis_id
    ? (records.analyses.get(zone.latest_valid_analysis_id) ?? null)
    : null;
  if (current?.calibration_version !== shelf.calibration_version)
    current = null;
  const latest = records.latest.find((a) => a.zone_id === zone.id) ?? null;
  const alert = records.alerts.find((a) => a.zone_id === zone.id) ?? null;
  const settings = settingsSchema.parse(zone.settings);
  return {
    id: zone.id as string,
    name: zone.name as string,
    roi: zone.roi,
    settings,
    setup_outdated: isStaleCalibration(settings),
    status: current
      ? (current.classification as string)
      : !shelf.reference_image_id
        ? "Needs setup"
        : shelf.last_error && latest && latest.outcome !== "Valid"
          ? "Review required"
          : "Not checked",
    current: formatAnalysis(current, assets),
    latest_attempt: formatAnalysis(latest, assets),
    active_alert: alert
      ? {
          ...alert,
          id: alert.id as string,
          severity: alert.severity as string,
          first_detected_at: alert.first_detected_at as string,
          last_detected_at: alert.last_detected_at as string,
          zone_name: zone.name,
          identifier: shelf.identifier,
          location: shelf.location,
          occupancy_ratio: records.analyses.get(alert.analysis_id)
            ?.occupancy_ratio,
          recommended_action: "Restock",
        }
      : null,
  };
}

type ZoneView = ReturnType<typeof zoneView>;

/** The zone whose reading represents the shelf: its worst one, or none if a zone is unread. */
function headlineZone(zones: ZoneView[]) {
  const reading = (value: string) =>
    zones.find((z) => z.current?.classification === value);
  const low = reading("Empty") ?? reading("Low");
  if (low) return low;
  return zones.length && zones.every((z) => z.current) ? zones[0] : null;
}

function newestAttempt(zones: ZoneView[]) {
  const attempts = zones.flatMap((z) =>
    z.latest_attempt ? [z.latest_attempt] : [],
  );
  const rank = (a: Row) =>
    new Date(a.created_at).getTime() * 2 + (a.outcome === "Valid" ? 0 : 1);
  return attempts.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

function shelfView(s: Row, records: Records, assets: Map<string, Row>) {
  const zones = records.zones
    .filter((z) => z.shelf_id === s.id)
    .map((z) => zoneView(s, z, records, assets));
  const headline = headlineZone(zones);
  const alerts = zones.flatMap((z) => (z.active_alert ? [z.active_alert] : []));
  return {
    id: s.id,
    identifier: s.identifier,
    name: s.name,
    location: s.location,
    category: s.category,
    demo: s.demo,
    calibration_version: s.calibration_version,
    reference_image_id: s.reference_image_id,
    roi: zones[0]?.roi ?? null,
    settings: zones[0]?.settings ?? settingsSchema.parse({}),
    setup_outdated: zones.some((z) => z.setup_outdated),
    placement_settings: placementSchema.parse(s.placement_settings),
    reference: pickAsset(assets, s.reference_image_id),
    placement_reference: pickAsset(assets, s.placement_reference_image_id),
    status: headline
      ? headline.status
      : !s.reference_image_id
        ? "Needs setup"
        : s.last_error
          ? "Review required"
          : "Not checked",
    current: headline?.current ?? null,
    latest_attempt: newestAttempt(zones),
    active_alert:
      alerts.find((a) => a.severity === "Empty") ?? alerts[0] ?? null,
    last_error: s.last_error,
    last_attempt_at: s.last_attempt_at,
    zones,
  };
}

async function hydrateShelves(rows: Row[], c?: Connection) {
  if (!rows.length) return [];
  const records = await loadZoneRecords(
    rows.map((s) => s.id as string),
    c,
  );
  const assets = await assetsById(
    [
      ...rows.flatMap((s) => [
        s.reference_image_id,
        s.placement_reference_image_id,
      ]),
      ...[...records.analyses.values()].flatMap(analysisAssetIds),
    ],
    c,
  );
  return rows.map((s) => shelfView(s, records, assets));
}

export async function shelfOut(s: Row, c?: Connection) {
  return (await hydrateShelves([s], c))[0];
}

export async function listShelves() {
  const store = await activeStore();
  const rows = await query("SELECT * FROM shelves WHERE store_id=$1", [
    store.id,
  ]);
  const records = await hydrateShelves(rows);
  const order: Record<string, number> = {
    Empty: 0,
    Low: 1,
    "Review required": 2,
    "Needs setup": 3,
    "Not checked": 4,
    Full: 5,
  };
  return records.sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      a.identifier.localeCompare(b.identifier),
  );
}

export async function createShelf(payload: Row, demo = false) {
  return transaction(async (c) => {
    const now = new Date(),
      store = await activeStore(c),
      id = randomUUID();
    const shelf = await insert(
      "shelves",
      {
        id,
        store_id: store.id,
        ...payload,
        demo,
        placement_settings: {},
        calibration_version: 0,
        created_at: now,
        updated_at: now,
      },
      c,
    );
    await insert(
      "zones",
      {
        id,
        shelf_id: id,
        name: "Row 1",
        position: 0,
        settings: {},
        created_at: now,
        updated_at: now,
      },
      c,
    );
    return shelf;
  });
}

/** Removes a shelf's rows inside the caller's transaction; returns its storage keys. */
export async function deleteShelfRecords(id: string, c: Connection) {
  const assets = await query(
    "SELECT storage_key FROM image_assets WHERE shelf_id=$1",
    [id],
    c,
  );
  await query(
    "UPDATE zones SET latest_valid_analysis_id=NULL WHERE shelf_id=$1",
    [id],
    c,
  );
  await update(
    "shelves",
    id,
    { reference_image_id: null, placement_reference_image_id: null },
    c,
  );
  for (const table of [
    "ingestion_receipts",
    "alerts",
    "analyses",
    "zones",
    "image_assets",
  ])
    await query(`DELETE FROM ${table} WHERE shelf_id=$1`, [id], c);
  await query("DELETE FROM shelves WHERE id=$1", [id], c);
  return assets.map((asset) => asset.storage_key as string);
}

export async function deleteShelf(id: string) {
  const keys = await transaction(async (c) => {
    await getShelf(id, c, true);
    return deleteShelfRecords(id, c);
  });
  // The deletion is committed. Storage failures must not report a failed deletion.
  await cleanup(keys).catch((error) => {
    console.error("Deleted shelf media cleanup failed", error);
  });
}

export async function decodeUpload(id: string, bytes: Buffer) {
  try {
    return await decode(bytes);
  } catch (e) {
    if (e instanceof HttpError)
      await transaction(async (c) => {
        await getShelf(id, c, true);
        await update(
          "shelves",
          id,
          {
            last_error: e.message,
            last_attempt_at: new Date(),
            updated_at: new Date(),
          },
          c,
        );
      });
    throw e;
  }
}

/**
 * Applies a staff action and returns the resulting task from the same
 * transaction, so no follow-up read can fail after the write committed.
 */
export async function staffAction(id: string, action: "acknowledge") {
  return transaction(async (c) => {
    const task = async () => {
      const a = (await query("SELECT * FROM alerts WHERE id=$1", [id], c))[0];
      if (!a) throw new HttpError(404, "Alert not found.");
      await getShelf(a.shelf_id, c, true);
      const current = (
        await query("SELECT * FROM alerts WHERE id=$1", [id], c)
      )[0];
      if (current.state === "Resolved")
        throw new HttpError(
          409,
          "This task is already closed. Refresh to see the current task.",
        );
      if (action === "acknowledge") {
        const changes = {
          state: "Acknowledged",
          acknowledged_at: current.acknowledged_at ?? new Date(),
        };
        await update("alerts", id, changes, c);
        return { ...current, ...changes };
      }
      return current;
    };
    return alertOut(await task(), c);
  });
}
