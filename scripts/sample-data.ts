/**
 * Fills the app with sample supermarket shelves for presentations.
 *
 *   npm run sample-data             add them (replaces earlier sample shelves)
 *   npm run sample-data -- remove   take them out again
 *
 * The photos are real; the Empty/Low/Full results, and the item boxes in
 * sample-boxes.json, are written by hand and were not measured by the detector. Sample shelves are marked `demo` and labelled in the UI.
 * Your own shelves are never touched. A database that is not on this machine is
 * refused unless the command also gets --remote.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  insert,
  pool,
  query,
  transaction,
  update,
  type Connection,
} from "../src/server/database";
import {
  ALGORITHM_VERSION,
  decode,
  type RGB,
} from "../src/server/shelf-analysis";
import { activeStore, deleteShelfRecords } from "../src/server/shelves";
import { scaleThresholds } from "../src/server/stocked-thresholds";
import { cleanup, writeAsset } from "../src/server/storage";
import { settingsSchema, type ROI } from "../src/server/validation";
import MARKED from "./sample-boxes.json";
import { boxesInZone, type Marked } from "./sample-boxes";

const FOLDER = "local-samples/store-photos";
const PREFIX = "sample-";
const HOUR = 3_600_000;
const FULL_COVERAGE = 0.6;

type Level = "Full" | "Low" | "Empty";
interface SampleZone {
  level: Level;
  percent: number;
  /** Hours since the alert was raised (Low, Empty) or resolved (Full). */
  hours?: number;
  /** A Full zone that had an alert until it was restocked. */
  resolved?: "Low" | "Empty";
  /** Where the zone is in the photo, and its name; by default the shelf's rows. */
  area?: { name: string; roi: ROI };
}
interface SampleShelf {
  photo: string;
  name: string;
  location: string;
  zones: SampleZone[];
}

const full = (percent: number): SampleZone => ({ level: "Full", percent });
const low = (percent: number, hours: number): SampleZone => ({
  level: "Low",
  percent,
  hours,
});
const empty = (percent: number, hours: number): SampleZone => ({
  level: "Empty",
  percent,
  hours,
});
const restocked = (
  percent: number,
  resolved: "Low" | "Empty",
  hours: number,
): SampleZone => ({ level: "Full", percent, resolved, hours });

/** The wine bays on the left of the aisle photo, and the snack shelves on the right. */
const WINE = { x: 0, y: 0, width: 0.45, height: 1 };
const SNACKS = { x: 0.6, y: 0, width: 0.4, height: 1 };

/** Percentages are estimated from how much of each photo's shelf space holds stock. */
export const SAMPLE_SHELVES: readonly SampleShelf[] = [
  {
    photo: "rice",
    name: "Rice",
    location: "Aisle 13",
    zones: [empty(4, 2)],
  },
  {
    photo: "canned-soup",
    name: "Canned soup",
    location: "Aisle 22",
    zones: [empty(2, 3)],
  },
  {
    photo: "dry-goods",
    name: "Dry goods",
    location: "Aisle 7",
    zones: [empty(6, 1)],
  },
  {
    photo: "household",
    name: "Household",
    location: "Aisle 12",
    zones: [empty(9, 50)],
  },
  {
    photo: "tissue",
    name: "Tissue",
    location: "Aisle 14",
    zones: [low(28, 6)],
  },
  {
    photo: "dairy",
    name: "Dairy",
    location: "Aisle 2",
    zones: [restocked(86, "Low", 4)],
  },
  {
    photo: "sauces",
    name: "Wine and snacks",
    location: "Aisle 9",
    zones: [
      { ...full(94), area: { name: "Wine", roi: WINE } },
      { ...low(13, 30), area: { name: "Snacks", roi: SNACKS } },
    ],
  },
  {
    photo: "bottled-water",
    name: "Bottled water",
    location: "Aisle 4",
    zones: [restocked(96, "Empty", 8)],
  },
  {
    photo: "instant-noodles",
    name: "Instant noodles",
    location: "Aisle 7",
    zones: [restocked(94, "Low", 26)],
  },
  {
    photo: "cereal",
    name: "Cereal",
    location: "Aisle 6",
    zones: [restocked(78, "Empty", 52)],
  },
  {
    photo: "soft-drinks",
    name: "Soft drinks",
    location: "Aisle 4",
    zones: [full(97)],
  },
  {
    photo: "cooking-oil",
    name: "Cooking oil",
    location: "Aisle 8",
    zones: [full(95)],
  },
  { photo: "chips", name: "Chips", location: "Aisle 5", zones: [full(97)] },
  { photo: "grains", name: "Grains", location: "Aisle 7", zones: [full(92)] },
];

async function remove(): Promise<number> {
  const { keys, count } = await transaction(async (c) => {
    const shelves = await query(
      "SELECT id FROM shelves WHERE demo=true AND identifier LIKE $1 FOR UPDATE",
      [`${PREFIX}%`],
      c,
    );
    const keys: string[] = [];
    let count = 0;
    for (const shelf of shelves) {
      const own = await query(
        "SELECT id FROM image_assets WHERE shelf_id=$1 AND demo=false LIMIT 1",
        [shelf.id],
        c,
      );
      if (own.length) continue;
      keys.push(...(await deleteShelfRecords(shelf.id, c)));
      count++;
    }
    return { keys, count };
  });
  await cleanup(keys);
  return count;
}

async function insertZone(
  c: Connection,
  ids: { shelf: string; reference: string; input: string },
  zone: SampleZone,
  position: number,
  count: number,
  now: Date,
  marked: Marked,
) {
  const id = randomUUID(),
    analysis = randomUUID();
  const at = new Date(now.getTime() - (zone.hours ?? 1) * HOUR);
  const roi = zone.area?.roi ?? {
    x: 0,
    y: position / count,
    width: 1,
    height: 1 / count,
  };
  await insert(
    "zones",
    {
      id,
      shelf_id: ids.shelf,
      name: zone.area?.name ?? `Row ${position + 1}`,
      position,
      roi,
      settings: settingsSchema.parse({
        ...scaleThresholds(FULL_COVERAGE),
        stocked_algorithm: ALGORITHM_VERSION,
      }),
      created_at: now,
      updated_at: now,
    },
    c,
  );
  await insert(
    "analyses",
    {
      id: analysis,
      shelf_id: ids.shelf,
      zone_id: id,
      input_image_id: ids.input,
      reference_image_id: ids.reference,
      outcome: "Valid",
      classification: zone.level,
      occupancy_ratio: (zone.percent / 100) * FULL_COVERAGE,
      warnings: JSON.stringify([]),
      algorithm_version: "sample-data",
      calibration_version: 1,
      snapshot: { roi, item_boxes: boxesInZone(marked, roi) },
      duration_ms: 0,
      created_at: at,
    },
    c,
  );
  await update("zones", id, { latest_valid_analysis_id: analysis }, c);
  const severity = zone.level === "Full" ? zone.resolved : zone.level;
  if (!severity) return;
  const isResolved = zone.level === "Full";
  const detected = isResolved ? new Date(at.getTime() - 5 * HOUR) : at;
  await insert(
    "alerts",
    {
      id: randomUUID(),
      shelf_id: ids.shelf,
      zone_id: id,
      analysis_id: analysis,
      severity,
      state: isResolved ? "Resolved" : "Open",
      first_detected_at: detected,
      last_detected_at: detected,
      resolved_at: isResolved ? at : null,
      resolution_reason: isResolved ? "Verified full" : null,
    },
    c,
  );
}

async function addShelf(sample: SampleShelf, image: RGB) {
  const created: string[] = [];
  try {
    await transaction(async (c) => {
      const now = new Date(),
        store = await activeStore(c),
        shelf = randomUUID();
      await insert(
        "shelves",
        {
          id: shelf,
          store_id: store.id,
          identifier: PREFIX + sample.photo,
          name: sample.name,
          location: sample.location,
          demo: true,
          placement_settings: {},
          calibration_version: 1,
          created_at: now,
          updated_at: now,
        },
        c,
      );
      const reference = await writeAsset(
        shelf,
        image,
        "Reference",
        true,
        created,
      );
      const input = await writeAsset(shelf, image, "Input", true, created);
      await insert("image_assets", reference, c);
      await insert("image_assets", input, c);
      await update("shelves", shelf, { reference_image_id: reference.id }, c);
      const ids = { shelf, reference: reference.id, input: input.id };
      for (const [position, zone] of sample.zones.entries())
        await insertZone(
          c,
          ids,
          zone,
          position,
          sample.zones.length,
          now,
          (MARKED as Record<string, Marked>)[sample.photo],
        );
    });
  } catch (error) {
    await cleanup(created);
    throw error;
  }
}

async function main() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("DATABASE_URL is not set.");
  const { host, hostname, pathname } = new URL(url);
  console.log(`Database: ${host}${pathname}`);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  if (!local && !process.argv.includes("--remote"))
    throw Error(
      "This database is not on this machine, so nothing was changed. Add --remote if you mean to change it.",
    );
  if (!local && !process.env.BLOB_READ_WRITE_TOKEN)
    throw Error(
      "BLOB_READ_WRITE_TOKEN is not set, so the photos would stay on this machine and show up broken. Nothing was changed.",
    );
  const removing = process.argv.includes("remove");
  if (removing) return console.log(`Removed ${await remove()} sample shelves.`);
  // Read every photo first, so a missing one stops the run before anything changes.
  const images = await Promise.all(
    SAMPLE_SHELVES.map(async (s) =>
      decode(await readFile(`${FOLDER}/${s.photo}.jpg`)),
    ),
  );
  await remove();
  for (const [index, sample] of SAMPLE_SHELVES.entries())
    await addShelf(sample, images[index]);
  console.log(`Added ${SAMPLE_SHELVES.length} sample shelves.`);
}

main()
  .catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
