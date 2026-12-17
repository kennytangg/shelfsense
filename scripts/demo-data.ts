/** The demo shelf `npm run reset-demo` puts in place: set up, and reading Full. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { query } from "../src/server/database";
import { decode } from "../src/server/shelf-analysis";
import { calibrate } from "../src/server/shelf-setup";
import { analyze } from "../src/server/shelf-checks";
import { activeStore, createShelf, zonesOf } from "../src/server/shelves";
import {
  calibrationSchema,
  shelfSchema,
  type ROI,
} from "../src/server/validation";
import { labelFor, parseManifest, type Manifest } from "./retail-eval";

export const DEMO_IDENTIFIER = "demo-shelf";
const RETAIL_FOLDER = "tests/fixtures/retail";

export interface DemoSet {
  reference: string;
  stocked: string;
  depleted: string;
  zones: { name: string; roi: ROI }[];
}

const placeholder: DemoSet = {
  reference: "tests/fixtures/shelves/sh-01-reference.png",
  stocked: "tests/fixtures/shelves/sh-01-full.png",
  depleted: "tests/fixtures/demo/depleted.png",
  zones: [
    { name: "Top row", roi: { x: 0.05, y: 0.1, width: 0.9, height: 0.39 } },
    { name: "Bottom row", roi: { x: 0.05, y: 0.51, width: 0.9, height: 0.39 } },
  ],
};

function retailSet(set: Manifest["sets"][number], folder: string): DemoSet {
  const shortZones = (frame: (typeof set.frames)[number]) =>
    set.zones.filter(
      (zone) => labelFor(frame.items[zone.name], zone.items_full) !== "Full",
    ).length;
  const [depleted] = [...set.frames].sort(
    (a, b) => shortZones(b) - shortZones(a),
  );
  if (!shortZones(depleted))
    throw Error(`${set.name} has no photo with a Low or Empty zone to demo.`);
  return {
    reference: join(folder, set.reference),
    stocked: join(folder, set.stocked),
    depleted: join(folder, depleted.file),
    zones: set.zones.map(({ name, roi }) => ({ name, roi })),
  };
}

/** The first setup of the retail test set once it exists, else drawn placeholder photos. */
export async function loadDemoSet(folder = RETAIL_FOLDER): Promise<DemoSet> {
  const path = join(folder, "manifest.json");
  if (!existsSync(path)) return placeholder;
  const manifest = parseManifest(JSON.parse(await readFile(path, "utf8")));
  return retailSet(manifest.sets[0], folder);
}

async function demoShelfId(): Promise<string> {
  const store = await activeStore();
  const [found] = await query(
    "SELECT id, demo FROM shelves WHERE store_id=$1 AND identifier=$2",
    [store.id, DEMO_IDENTIFIER],
  );
  if (found && !found.demo)
    throw Error(
      `A shelf called "${DEMO_IDENTIFIER}" exists and is not a demo shelf. It was left unchanged.`,
    );
  if (found) return found.id;
  const shelf = await createShelf(
    shelfSchema.parse({
      identifier: DEMO_IDENTIFIER,
      name: "Demo shelf",
      location: "Demo aisle",
    }),
    true,
  );
  return shelf.id;
}

/**
 * Creates the demo shelf, or sets the existing one up again. A new calibration
 * lets the same photos be uploaded again, and the Full check closes open alerts.
 * Earlier photos and history are kept.
 */
export async function seedDemo(set: DemoSet): Promise<string> {
  const load = async (file: string) => decode(await readFile(file));
  const [reference, stocked] = await Promise.all([
    load(set.reference),
    load(set.stocked),
  ]);
  const id = await demoShelfId();
  const previous = await zonesOf(id);
  const zones = set.zones.map((zone) => {
    const old = previous.find((z) => z.name === zone.name);
    return old ? { ...zone, id: old.id as string } : zone;
  });
  await calibrate(id, reference, calibrationSchema.parse({ zones }), true, {
    stocked,
  });
  await analyze(id, stocked, { demo: true });
  const notFull = await query(
    `SELECT z.name FROM zones z LEFT JOIN analyses a ON a.id = z.latest_valid_analysis_id
     WHERE z.shelf_id=$1 AND z.archived_at IS NULL AND a.classification IS DISTINCT FROM 'Full'`,
    [id],
  );
  if (notFull.length)
    throw Error(
      `The stocked photo does not read Full in: ${notFull.map((z) => z.name).join(", ")}. Check the zones and photos in ${set.stocked}.`,
    );
  return id;
}
