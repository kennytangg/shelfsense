/** One photo, several monitored zones: setup rules, per-zone results and per-zone alerts. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import sharp, { type OverlayOptions } from "sharp";

const target = process.env.TEST_DATABASE_URL;
const skip = target ? false : "TEST_DATABASE_URL required";
const schema = "test_" + randomUUID().replaceAll("-", "");
let admin: Pool, media: string;
let db: typeof import("../src/server/database");
let api: typeof import("../src/server/http");
const images: Record<string, Buffer> = {};

const top = { x: 0.05, y: 0.1, width: 0.9, height: 0.39 };
const bottom = { x: 0.05, y: 0.51, width: 0.9, height: 0.39 };
const rows = [
  { name: "Row 1", roi: top },
  { name: "Row 2", roi: bottom },
];

async function buildImages() {
  const path = (name: string) => `tests/fixtures/shelves/${name}.png`;
  const reference = await readFile(path("sh-01-reference"));
  const full = path("sh-01-full");
  const cut = (left: number, topEdge: number, width: number, height: number) =>
    sharp(full).extract({ left, top: topEdge, width, height }).toBuffer();
  const twoOnTop = { input: await cut(30, 51, 130, 142), left: 30, top: 51 };
  const bottomRow = { input: await cut(30, 206, 576, 145), left: 30, top: 206 };
  const compose = (layers: OverlayOptions[]) =>
    sharp(reference).composite(layers).png().toBuffer();
  const black = {
    input: {
      create: {
        width: 560,
        height: 150,
        channels: 3 as const,
        background: "#000",
      },
    },
    left: 40,
    top: 207,
  };
  images.empty = reference;
  images.full = await readFile(full);
  images.mismatched = await readFile(path("mismatched"));
  images.topLow = await compose([twoOnTop, bottomRow]);
  images.topFullOnly = await readFile(path("sh-01-low"));
  // Top row's products in reverse order: everything present, nothing where it was.
  const topRow = sharp(full).extract({
    left: 30,
    top: 51,
    width: 576,
    height: 142,
  });
  images.swapped = await compose([
    { input: await topRow.clone().flop().toBuffer(), left: 30, top: 51 },
    bottomRow,
  ]);
  images.bottomDark = await compose([
    { input: await cut(30, 51, 576, 142), left: 30, top: 51 },
    black,
  ]);
}

before(async () => {
  if (!target) return;
  const url = new URL(target);
  admin = new Pool({ connectionString: url.toString() });
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set("options", `-csearch_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  media = await mkdtemp(tmpdir() + "/shelfsense-zones-");
  process.env.MEDIA_DIR = media;
  db = await import("../src/server/database");
  api = await import("../src/server/http");
  await (await import("../scripts/migrate")).migrate();
  await (await import("../scripts/maintenance")).initialize();
  await buildImages();
});
after(async () => {
  if (!admin) return;
  await db.pool().end();
  await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
  await rm(media, { recursive: true, force: true });
});

type Zone = {
  id: string;
  name: string;
  roi: object;
  status: string;
  settings: { stocked_coverage: number | null };
  current: { id: string; classification: string } | null;
  latest_attempt: { outcome: string; warnings: string[] } | null;
  active_alert: { id: string; severity: string } | null;
};
type Detail = {
  status: string;
  calibration_version: number;
  last_error: string | null;
  zones: Zone[];
};

const request = (path: string, init?: RequestInit) =>
  api.handle(new Request("http://localhost/api" + path, init));
const detail = async (id: string): Promise<Detail> =>
  (await request("/shelves/" + id)).json();
const blob = (name: string) =>
  new Blob([new Uint8Array(images[name])], { type: "image/png" });

async function create() {
  const response = await request("/shelves", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Zoned", location: "Aisle 1" }),
  });
  assert.equal(response.status, 201);
  return (await response.json()).id as string;
}
async function setup(id: string, zones: object[], stocked = "full") {
  const form = new FormData();
  form.append("file", blob("empty"), "empty.png");
  form.append("stocked", blob(stocked), "stocked.png");
  form.append("config", JSON.stringify({ zones }));
  const response = await request(`/shelves/${id}/calibration`, {
    method: "POST",
    body: form,
  });
  return { status: response.status, data: await response.json() };
}
async function check(id: string, name: string, ingestion = false) {
  const form = new FormData();
  form.append("file", blob(name), "photo.png");
  if (ingestion) form.append("ingestion", "true");
  const response = await request(`/shelves/${id}/analyses`, {
    method: "POST",
    body: form,
  });
  assert.equal(response.status, 201);
  return response.json();
}
async function twoRowShelf() {
  const id = await create();
  assert.equal((await setup(id, rows)).status, 200);
  return id;
}
const integration = (name: string, fn: () => Promise<void>) =>
  test(name, { skip }, fn);

integration(
  "a new shelf has one unconfigured zone and needs setup",
  async () => {
    const s = await detail(await create());
    assert.equal(s.status, "Needs setup");
    assert.deepEqual(
      s.zones.map((z) => [z.name, z.roi]),
      [["Row 1", null]],
    );
  },
);

integration("setup calibrates each zone from its own area", async () => {
  const s = await detail(await twoRowShelf());
  assert.equal(s.calibration_version, 1);
  assert.deepEqual(
    s.zones.map((z) => [z.name, z.roi]),
    [
      ["Row 1", top],
      ["Row 2", bottom],
    ],
  );
  for (const zone of s.zones) assert.ok(zone.settings.stocked_coverage! > 0.3);
});

integration("one photo is stored once and classifies every zone", async () => {
  const id = await twoRowShelf();
  await check(id, "topLow");
  const s = await detail(id);
  assert.deepEqual(
    s.zones.map((z) => z.current?.classification),
    ["Low", "Full"],
  );
  assert.equal(s.status, "Low");
  const stored = await db.query(
    "SELECT count(*)::int AS analyses, count(DISTINCT input_image_id)::int AS photos FROM analyses WHERE shelf_id=$1",
    [id],
  );
  assert.deepEqual(stored, [{ analyses: 2, photos: 1 }]);
});

integration("each zone raises and clears its own alert", async () => {
  const id = await twoRowShelf();
  await check(id, "topLow");
  let s = await detail(id);
  assert.equal(s.zones[0].active_alert?.severity, "Low");
  assert.equal(s.zones[1].active_alert, null);
  await check(id, "topFullOnly");
  s = await detail(id);
  assert.equal(s.zones[0].active_alert, null);
  assert.equal(s.zones[1].active_alert?.severity, "Empty");
  assert.equal(s.status, "Empty");
  await check(id, "empty");
  s = await detail(id);
  assert.deepEqual(
    s.zones.map((z) => z.active_alert?.severity),
    ["Empty", "Empty"],
  );
  await check(id, "full");
  s = await detail(id);
  assert.deepEqual(
    s.zones.map((z) => z.active_alert),
    [null, null],
  );
  assert.equal(s.status, "Full");
});

integration(
  "a whole-photo failure marks every zone for review and keeps their results",
  async () => {
    const id = await twoRowShelf();
    await check(id, "topLow");
    const before = await detail(id);
    await check(id, "mismatched");
    const s = await detail(id);
    assert.deepEqual(
      s.zones.map((z) => z.latest_attempt?.outcome),
      ["Review required", "Review required"],
    );
    assert.deepEqual(
      s.zones.map((z) => z.current?.id),
      before.zones.map((z) => z.current?.id),
    );
    assert.equal(s.zones[0].active_alert?.id, before.zones[0].active_alert?.id);
    assert.equal(
      s.last_error,
      "This photo's shape doesn't match the setup photo. Use the same camera, held the same way. Retake from the reference position.",
    );
  },
);

integration(
  "a problem in one zone leaves that zone's result and alert alone and updates the other",
  async () => {
    const id = await twoRowShelf();
    await check(id, "empty");
    const before = await detail(id);
    await check(id, "bottomDark");
    const s = await detail(id);
    assert.equal(s.zones[0].current?.classification, "Full");
    assert.equal(s.zones[0].active_alert, null);
    assert.equal(s.zones[1].latest_attempt?.outcome, "Review required");
    assert.equal(s.zones[1].current?.id, before.zones[1].current?.id);
    assert.equal(s.zones[1].active_alert?.id, before.zones[1].active_alert?.id);
    assert.match(s.last_error!, /^Row 2: /);
  },
);

integration(
  "a shelf is not reported Full while one of its zones has no reading",
  async () => {
    const id = await twoRowShelf();
    await check(id, "bottomDark");
    const s = await detail(id);
    assert.deepEqual(
      s.zones.map((z) => z.status),
      ["Full", "Review required"],
    );
    assert.notEqual(s.status, "Full");
  },
);

integration(
  "a repeated photo returns the earlier result for all zones",
  async () => {
    const id = await twoRowShelf();
    const first = await check(id, "topLow", true);
    const again = await check(id, "topLow", true);
    assert.equal(again.duplicate, true);
    assert.equal(again.id, first.id);
    assert.equal(
      (await db.query("SELECT id FROM analyses WHERE shelf_id=$1", [id]))
        .length,
      2,
    );
  },
);

integration(
  "setup is rejected as a whole, naming the zone with no product in the stocked photo",
  async () => {
    const id = await create();
    const files = (await readdir(media)).length;
    const result = await setup(id, rows, "topFullOnly");
    assert.equal(result.status, 422);
    assert.match(result.data.detail, /^Row 2: /);
    const s = await detail(id);
    assert.equal(s.calibration_version, 0);
    assert.equal(s.zones.length, 1);
    assert.equal((await readdir(media)).length, files);
  },
);

integration("setup rejects overlapping zones", async () => {
  const result = await setup(await create(), [
    { name: "Row 1", roi: top },
    { name: "Row 2", roi: { ...bottom, y: 0.3 } },
  ]);
  assert.equal(result.status, 422);
  assert.match(result.data.detail, /Row 1 and Row 2 overlap/);
});

integration("setup rejects zero zones and more than 12", async () => {
  const id = await create();
  assert.equal((await setup(id, [])).status, 422);
  const many = Array.from({ length: 13 }, (_, i) => ({
    name: `Row ${i + 1}`,
    roi: { x: 0, y: i / 13, width: 1, height: 1 / 13 },
  }));
  const result = await setup(id, many);
  assert.equal(result.status, 422);
  assert.match(result.data.detail, /12 zones/);
});

integration("setup rejects two zones with the same name", async () => {
  const result = await setup(await create(), [
    { name: "Snacks", roi: top },
    { name: "snacks", roi: bottom },
  ]);
  assert.equal(result.status, 422);
  assert.match(result.data.detail, /different name/);
});

integration("renaming a zone keeps its id and history", async () => {
  const id = await twoRowShelf();
  await check(id, "topLow");
  const [first, second] = (await detail(id)).zones;
  const result = await setup(id, [
    { id: first.id, name: "Cereal", roi: top },
    { id: second.id, name: "Oats", roi: bottom },
  ]);
  assert.equal(result.status, 200);
  const s = await detail(id);
  assert.deepEqual(
    s.zones.map((z) => [z.id, z.name]),
    [
      [first.id, "Cereal"],
      [second.id, "Oats"],
    ],
  );
  assert.ok(first.active_alert);
  assert.equal(s.zones[0].active_alert?.id, first.active_alert.id);
});

integration(
  "changing the setup requires a fresh photo for every zone and keeps open alerts",
  async () => {
    const id = await twoRowShelf();
    await check(id, "topLow");
    const before = await detail(id);
    const [first, second] = before.zones;
    await setup(id, [
      { id: first.id, name: "Row 1", roi: top },
      { id: second.id, name: "Row 2", roi: bottom },
    ]);
    const s = await detail(id);
    assert.equal(s.calibration_version, 2);
    assert.deepEqual(
      s.zones.map((z) => z.current),
      [null, null],
    );
    assert.ok(s.zones[0].active_alert);
  },
);

integration(
  "a removed zone disappears, its alert is closed and its history is kept",
  async () => {
    const id = await twoRowShelf();
    await check(id, "empty");
    const [first, second] = (await detail(id)).zones;
    const result = await setup(id, [{ id: first.id, name: "Row 1", roi: top }]);
    assert.equal(result.status, 200);
    assert.deepEqual(
      (await detail(id)).zones.map((z) => z.id),
      [first.id],
    );
    assert.deepEqual(
      await db.query(
        "SELECT state, resolution_reason FROM alerts WHERE zone_id=$1",
        [second.id],
      ),
      [{ state: "Resolved", resolution_reason: "Zone removed" }],
    );
    assert.equal(
      (await db.query("SELECT id FROM analyses WHERE zone_id=$1", [second.id]))
        .length,
      1,
    );
  },
);

integration("setup cannot claim a zone from another shelf", async () => {
  const other = (await detail(await twoRowShelf())).zones[0];
  const result = await setup(await create(), [
    { id: other.id, name: "Row 1", roi: top },
  ]);
  assert.equal(result.status, 422);
});

integration("placement is compared zone by zone", async () => {
  const id = await twoRowShelf();
  const form = new FormData();
  form.append("file", blob("full"), "full.png");
  form.append("calibration_version", "1");
  const saved = await request(`/shelves/${id}/placement`, {
    method: "POST",
    body: form,
  });
  assert.equal(saved.status, 200);
  await check(id, "topFullOnly");
  const results = await db.query(
    "SELECT z.name, a.placement_result->>'status' AS status FROM analyses a JOIN zones z ON z.id=a.zone_id WHERE a.shelf_id=$1 ORDER BY z.position",
    [id],
  );
  assert.deepEqual(results, [
    { name: "Row 1", status: "Matches reference" },
    { name: "Row 2", status: "Not enough evidence" },
  ]);
});

integration("history names the zone each result belongs to", async () => {
  const id = await twoRowShelf();
  await check(id, "topLow");
  const history: { zone_name: string }[] = await (
    await request(`/shelves/${id}/analyses`)
  ).json();
  assert.deepEqual(history.map((a) => a.zone_name).sort(), ["Row 1", "Row 2"]);
});

integration("deleting the shelf removes its zones", async () => {
  const id = await twoRowShelf();
  await check(id, "empty");
  assert.equal(
    (await request(`/shelves/${id}`, { method: "DELETE" })).status,
    200,
  );
  assert.equal(
    (await db.query("SELECT id FROM zones WHERE shelf_id=$1", [id])).length,
    0,
  );
});

integration(
  "the dashboard overview has each zone's status, share of full stock, time and alert",
  async () => {
    const id = await twoRowShelf();
    await check(id, "topLow");
    const response = await request("/overview");
    assert.equal(response.status, 200);
    const overview = await response.json();
    const shelf = overview.shelves.find((s: { id: string }) => s.id === id);
    assert.equal(shelf.name, "Zoned");
    assert.equal(shelf.zones.length, 2);
    const [low, full] = shelf.zones;
    assert.equal(low.classification, "Low");
    assert.ok(low.percent_of_full >= 11 && low.percent_of_full <= 30);
    assert.equal(low.active_alert.severity, "Low");
    assert.ok(low.active_alert.first_detected_at);
    assert.equal(full.classification, "Full");
    assert.ok(full.percent_of_full > 90 && full.percent_of_full <= 100);
    assert.equal(full.active_alert, null);
    assert.equal(full.checked_at, low.checked_at);
    assert.equal(overview.last_analysis_at, low.checked_at);
  },
);

integration(
  "the overview is polled often, so it leaves out photos, areas and settings",
  async () => {
    const id = await twoRowShelf();
    await check(id, "topLow");
    const text = await (await request("/overview")).text();
    for (const field of ["/media/", "roi", "settings", "snapshot"])
      assert.ok(!text.includes(field), field);
  },
);

type Comparison = {
  photo: { id: string } | null;
  zones: {
    name: string;
    reason: string | null;
    after: { classification: string; percent_of_full: number } | null;
    before: {
      classification: string;
      percent_of_full: number;
      photo: { id: string };
    } | null;
    overlay_url: string | null;
  }[];
};
const comparison = async (id: string, photo?: string): Promise<Comparison> => {
  const response = await request(
    `/shelves/${id}/comparison${photo ? `?photo=${photo}` : ""}`,
  );
  assert.equal(response.status, 200);
  return response.json();
};
const NO_EARLIER = "No earlier photo with this setup to compare yet.";

integration(
  "a shelf that was never checked has nothing to compare",
  async () => {
    assert.deepEqual(await comparison(await twoRowShelf()), {
      photo: null,
      zones: [],
    });
  },
);

integration(
  "the first photo after setup has nothing to compare with",
  async () => {
    const id = await twoRowShelf();
    await check(id, "full");
    const result = await comparison(id);
    assert.deepEqual(
      result.zones.map((z) => [z.name, z.reason, z.before, z.overlay_url]),
      [
        ["Row 1", NO_EARLIER, null, null],
        ["Row 2", NO_EARLIER, null, null],
      ],
    );
  },
);

integration(
  "each zone is compared with its previous reading: status and share of full",
  async () => {
    const id = await twoRowShelf();
    await check(id, "full");
    const first = (await comparison(id)).photo!.id;
    await check(id, "topLow");
    const result = await comparison(id);
    assert.notEqual(result.photo!.id, first);
    const [top, bottom] = result.zones;
    assert.equal(top.before!.classification, "Full");
    assert.equal(top.after!.classification, "Low");
    assert.ok(top.before!.percent_of_full - top.after!.percent_of_full > 60);
    assert.equal(top.before!.photo.id, first);
    assert.equal(bottom.before!.classification, "Full");
    assert.equal(bottom.after!.classification, "Full");
  },
);

integration(
  "the overlay is red where stock left and clear where nothing changed",
  async () => {
    const id = await twoRowShelf();
    await check(id, "full");
    await check(id, "topLow");
    const colours = async (url: string) => {
      const response = await request(url.replace(/^\/api/, ""));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/png");
      const { data } = await sharp(Buffer.from(await response.arrayBuffer()))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const count = { gone: 0, added: 0 };
      for (let i = 0; i < data.length; i += 4)
        if (data[i + 3]) count[data[i] > data[i + 1] ? "gone" : "added"]++;
      return count;
    };
    const [top, bottom] = (await comparison(id)).zones;
    const topColours = await colours(top.overlay_url!);
    assert.ok(topColours.gone > 10_000);
    assert.equal(topColours.added, 0);
    assert.deepEqual(await colours(bottom.overlay_url!), { gone: 0, added: 0 });
  },
);

integration(
  "a zone that failed in between is compared with its last valid reading",
  async () => {
    const id = await twoRowShelf();
    await check(id, "full");
    const first = (await comparison(id)).photo!.id;
    await check(id, "bottomDark");
    await check(id, "topLow");
    const [top, bottom] = (await comparison(id)).zones;
    assert.notEqual(top.before!.photo.id, first);
    assert.equal(bottom.before!.photo.id, first);
  },
);

integration("a zone that could not be read in this photo says so", async () => {
  const id = await twoRowShelf();
  await check(id, "full");
  await check(id, "bottomDark");
  const bottom = (await comparison(id)).zones[1];
  assert.equal(bottom.reason, "This zone could not be checked in this photo.");
  assert.equal(bottom.after, null);
});

integration(
  "a photo that failed completely does not replace the comparison shown",
  async () => {
    const id = await twoRowShelf();
    await check(id, "full");
    await check(id, "topLow");
    const before = await comparison(id);
    await check(id, "mismatched");
    assert.deepEqual(await comparison(id), before);
  },
);

integration("photos from before a setup change are not compared", async () => {
  const id = await twoRowShelf();
  await check(id, "full");
  const zones = (await detail(id)).zones.map(({ id, name }, i) => ({
    id,
    name,
    roi: rows[i].roi,
  }));
  assert.equal((await setup(id, zones)).status, 200);
  assert.deepEqual(await comparison(id), { photo: null, zones: [] });
  await check(id, "topLow");
  assert.deepEqual(
    (await comparison(id)).zones.map((z) => z.reason),
    [NO_EARLIER, NO_EARLIER],
  );
});

integration("an earlier photo from the history can be opened", async () => {
  const id = await twoRowShelf();
  await check(id, "full");
  await check(id, "topLow");
  const second = (await comparison(id)).photo!.id;
  await check(id, "empty");
  const result = await comparison(id, second);
  assert.equal(result.photo!.id, second);
  assert.equal(result.zones[0].after!.classification, "Low");
});

integration(
  "checks saved before masks were kept still compare, without an overlay",
  async () => {
    const id = await twoRowShelf();
    await check(id, "full");
    await db.query("UPDATE analyses SET mask_image_id=NULL WHERE shelf_id=$1", [
      id,
    ]);
    await check(id, "topLow");
    const top = (await comparison(id)).zones[0];
    assert.equal(top.before!.classification, "Full");
    assert.equal(top.overlay_url, null);
  },
);

integration("comparisons cannot reach another shelf's photos", async () => {
  const id = await twoRowShelf();
  await check(id, "full");
  await check(id, "topLow");
  const other = await twoRowShelf();
  const photo = (await comparison(id)).photo!.id;
  assert.equal(
    (await request(`/shelves/${other}/comparison?photo=${photo}`)).status,
    404,
  );
  const [row] = await db.query(
    "SELECT id FROM analyses WHERE shelf_id=$1 LIMIT 1",
    [id],
  );
  assert.equal(
    (await request(`/shelves/${other}/diff?analysis=${row.id}`)).status,
    404,
  );
});

/** A magenta block stands in for a shopper, so its pixels are easy to look for. */
const SHOPPER = "#ff00ff";
async function withShopper(
  name: string,
  area: { left: number; top: number; width: number; height: number },
) {
  const { left, top: topEdge, ...size } = area;
  images.shopper = await sharp(images[name])
    .removeAlpha()
    .composite([
      {
        input: {
          create: { ...size, channels: 3 as const, background: SHOPPER },
        },
        left,
        top: topEdge,
      },
    ])
    .png()
    .toBuffer();
}
async function storedInput(id: string) {
  const [asset] = await db.query(
    "SELECT i.storage_key FROM analyses a JOIN image_assets i ON i.id=a.input_image_id WHERE a.shelf_id=$1 ORDER BY a.created_at DESC LIMIT 1",
    [id],
  );
  const { data, info } = await sharp(
    await readFile(`${media}/${asset.storage_key}`),
  )
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let shopperPixels = 0;
  for (let i = 0; i < data.length; i += 3)
    if (data[i] > 240 && data[i + 1] < 15 && data[i + 2] > 240) shopperPixels++;
  return { width: info.width, height: info.height, shopperPixels };
}
const topOnly = [{ name: "Row 1", roi: top }];

integration("a stored check photo is cropped to the zones", async () => {
  const id = await create();
  assert.equal((await setup(id, topOnly)).status, 200);
  await withShopper("full", { left: 200, top: 260, width: 120, height: 130 });
  await check(id, "shopper");
  const stored = await storedInput(id);
  assert.equal((await detail(id)).zones[0].current?.classification, "Full");
  assert.equal(stored.shopperPixels, 0);
  assert.ok(stored.height < 200);
});

integration(
  "a zone that could not be read is blanked in the stored photo",
  async () => {
    const id = await twoRowShelf();
    // Someone in front of the bottom row, large enough that the row cannot be read.
    await withShopper("bottomDark", {
      left: 300,
      top: 260,
      width: 40,
      height: 60,
    });
    await check(id, "shopper");
    assert.equal(
      (await detail(id)).zones[1].latest_attempt?.outcome,
      "Review required",
    );
    assert.equal((await storedInput(id)).shopperPixels, 0);
  },
);

integration("a photo that cannot be checked at all is not kept", async () => {
  const id = await twoRowShelf();
  images.shopper = await sharp({
    create: { width: 300, height: 600, channels: 3, background: SHOPPER },
  })
    .png()
    .toBuffer();
  await check(id, "shopper");
  assert.equal(
    (await detail(id)).zones[0].latest_attempt?.outcome,
    "Review required",
  );
  assert.equal((await storedInput(id)).shopperPixels, 0);
});

integration("the empty reference photo is kept in full", async () => {
  const id = await create();
  assert.equal((await setup(id, topOnly)).status, 200);
  const shelf = await (await request("/shelves/" + id)).json();
  assert.deepEqual([shelf.reference.width, shelf.reference.height], [640, 400]);
});

integration(
  "comparison overlays are positioned on the cropped photo",
  async () => {
    const id = await create();
    assert.equal((await setup(id, topOnly)).status, 200);
    await check(id, "full");
    await check(id, "topLow");
    const result: { zones: { roi: typeof top }[] } = await (
      await request(`/shelves/${id}/comparison`)
    ).json();
    // The zone is 39% of the original photo's height and nearly all of the stored one's.
    const { roi } = result.zones[0];
    assert.ok(roi.height > 0.85 && roi.height < 1, String(roi.height));
    assert.ok(roi.y > 0 && roi.y < 0.08, String(roi.y));
  },
);

test(
  "the demo shelf is seeded Full, alerts on its depleted photo, and resets for another run",
  {
    skip,
  },
  async () => {
    const { loadDemoSet, seedDemo } = await import("../scripts/demo-data");
    const set = await loadDemoSet("tests/fixtures/no-retail-photos");
    const depleted = await readFile(set.depleted);
    const full = await readFile(set.stocked);
    const id = await seedDemo(set);
    const levels = async () =>
      (
        await db.query(
          `SELECT z.name, a.classification FROM zones z
         LEFT JOIN analyses a ON a.id = z.latest_valid_analysis_id
         WHERE z.shelf_id=$1 AND z.archived_at IS NULL ORDER BY z.position`,
          [id],
        )
      ).map((row) => `${row.name}: ${row.classification}`);
    const activeAlerts = async () =>
      (
        await db.query(
          "SELECT id FROM alerts WHERE shelf_id=$1 AND state IN ('Open','Acknowledged')",
          [id],
        )
      ).length;
    const { decode } = await import("../src/server/shelf-analysis");
    const { analyzeWithStatus } = await import("../src/server/shelf-checks");
    // Like an HTTP upload: user-owned, deduplicated by the photo's bytes.
    const upload = async (bytes: Buffer) =>
      analyzeWithStatus(id, await decode(bytes), {
        digest: createHash("sha256").update(bytes).digest("hex"),
      });
    const allFull = ["Top row: Full", "Bottom row: Full"];
    const short = ["Top row: Low", "Bottom row: Empty"];

    assert.deepEqual(await levels(), allFull);
    await upload(depleted);
    assert.deepEqual(await levels(), short);
    assert.equal(await activeAlerts(), 2);
    await upload(full);
    assert.deepEqual(await levels(), allFull);
    assert.equal(await activeAlerts(), 0);

    // A rehearsal abandoned halfway, with alerts open and user-owned photos saved.
    await seedDemo(set);
    await upload(depleted);
    const images = async () =>
      (await db.query("SELECT id FROM image_assets WHERE shelf_id=$1", [id]))
        .length;
    const before = await images();
    assert.equal(await seedDemo(set), id);
    assert.deepEqual(await levels(), allFull);
    assert.equal(await activeAlerts(), 0);
    assert.ok((await images()) > before, "earlier photos are kept");
    assert.equal((await upload(depleted)).duplicate, false);
    assert.deepEqual(await levels(), short);
  },
);

test(
  "demo seeding refuses to touch a staff shelf that has the demo name",
  {
    skip,
  },
  async () => {
    const { loadDemoSet, seedDemo, DEMO_IDENTIFIER } = await import(
      "../scripts/demo-data"
    );
    await db.query("UPDATE shelves SET demo=false WHERE identifier=$1", [
      DEMO_IDENTIFIER,
    ]);
    const snapshot = () =>
      db.query("SELECT calibration_version FROM shelves WHERE identifier=$1", [
        DEMO_IDENTIFIER,
      ]);
    const before = await snapshot();
    await assert.rejects(
      seedDemo(await loadDemoSet("tests/fixtures/no-retail-photos")),
      /not a demo shelf/,
    );
    assert.deepEqual(await snapshot(), before);
  },
);

/** A local stand-in for a chat webhook, collecting what ShelfSense sends. */
async function webhookInbox() {
  const { createServer } = await import("node:http");
  const received: { text: string; content: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push(JSON.parse(body));
      res.end("ok");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  process.env.ALERT_WEBHOOK_URL = `http://127.0.0.1:${port}/hook`;
  /** Waits for `count` messages, then a little longer to catch any extra. */
  const settle = async (count: number) => {
    for (let i = 0; i < 100 && received.length < count; i++)
      await new Promise((done) => setTimeout(done, 20));
    await new Promise((done) => setTimeout(done, 200));
    return received.splice(0).map((m) => m.text);
  };
  const close = () => {
    delete process.env.ALERT_WEBHOOK_URL;
    server.close();
  };
  return { settle, close };
}

integration(
  "staff get a chat message when an alert opens or gets worse, not on repeats",
  async () => {
    const inbox = await webhookInbox();
    try {
      const id = await twoRowShelf();
      await check(id, "full");
      assert.deepEqual(await inbox.settle(0), []);
      await check(id, "topLow");
      const [opened] = await inbox.settle(1);
      assert.match(opened, /Zoned · Row 1 is Low \(\d+% of full\)/);
      assert.match(opened, new RegExp(`http://localhost/shelves/${id}`));
      await check(id, "topLow");
      assert.deepEqual(await inbox.settle(0), [], "same alert again");
      await check(id, "empty");
      const worse = await inbox.settle(2);
      assert.deepEqual(worse.map((text) => text.split(" (")[0]).sort(), [
        "ShelfSense: Zoned · Row 1 is Empty",
        "ShelfSense: Zoned · Row 2 is Empty",
      ]);
      await check(id, "full");
      assert.deepEqual(await inbox.settle(0), [], "clearing sends nothing");
    } finally {
      inbox.close();
    }
  },
);

integration(
  "a failing chat webhook does not fail the stock check",
  async () => {
    process.env.ALERT_WEBHOOK_URL = "http://127.0.0.1:9/unreachable";
    try {
      const id = await twoRowShelf();
      const result = await check(id, "topLow");
      assert.equal(result.outcome, "Valid");
    } finally {
      delete process.env.ALERT_WEBHOOK_URL;
    }
  },
);

integration(
  "the overview flags zones whose products look out of place",
  async () => {
    const id = await twoRowShelf();
    const form = new FormData();
    form.append("file", blob("full"), "full.png");
    form.append("calibration_version", "1");
    assert.equal(
      (
        await request(`/shelves/${id}/placement`, {
          method: "POST",
          body: form,
        })
      ).status,
      200,
    );
    const zonesOf = async () => {
      const { shelves } = await (await request("/overview")).json();
      const shelf = shelves.find((s: { id: string }) => s.id === id);
      return shelf.zones.map((z: { name: string; misplaced: boolean }) => [
        z.name,
        z.misplaced,
      ]);
    };
    await check(id, "full");
    assert.deepEqual(await zonesOf(), [
      ["Row 1", false],
      ["Row 2", false],
    ]);
    await check(id, "swapped");
    assert.deepEqual(await zonesOf(), [
      ["Row 1", true],
      ["Row 2", false],
    ]);
  },
);
