import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { readFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { config } from "dotenv";
import { EMPTY_LEVEL, FULL_LEVEL } from "../src/server/stocked-thresholds";
config({ path: ".env", quiet: true });
const application = process.env.DATABASE_URL;
const target = process.env.TEST_DATABASE_URL;
const enabled = !!target;
let admin: Pool, schema: string, media: string;
let db: typeof import("../src/server/database"),
  service: typeof import("../src/server/shelves") &
    typeof import("../src/server/shelf-setup") &
    typeof import("../src/server/shelf-checks"),
  api: typeof import("../src/server/http"),
  migration: typeof import("../scripts/migrate");
const paths = ["reference", "low", "empty", "full", "misplaced", "mismatched"];
const images: Record<string, Buffer> = {};
const roi = { x: 0.05, y: 0.1, width: 0.9, height: 0.8 };
before(async () => {
  if (!target) return;
  const url = new URL(target),
    app = application ? new URL(application) : null;
  if (
    url.protocol !== "postgresql:" ||
    !url.pathname ||
    url.pathname === app?.pathname
  )
    throw Error("TEST_DATABASE_URL must name a separate PostgreSQL database");
  schema = "test_" + randomUUID().replaceAll("-", "");
  admin = new Pool({ connectionString: url.toString() });
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set("options", `-csearch_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  media = await mkdtemp(tmpdir() + "/shelfsense-node-");
  process.env.MEDIA_DIR = media;
  db = await import("../src/server/database");
  service = {
    ...(await import("../src/server/shelves")),
    ...(await import("../src/server/shelf-setup")),
    ...(await import("../src/server/shelf-checks")),
  };
  api = await import("../src/server/http");
  migration = await import("../scripts/migrate");
  await migration.migrate();
  const { initialize } = await import("../scripts/maintenance");
  await initialize();
  for (const name of paths)
    images[name] = await readFile(
      `tests/fixtures/shelves/${name === "reference" || name === "empty" ? "sh-01-reference" : name === "mismatched" ? "mismatched" : "sh-01-" + name}.png`,
    );
});
after(async () => {
  if (!admin) return;
  await db.pool().end();
  await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
  await rm(media, { recursive: true, force: true });
});
async function request(path: string, method = "GET", payload?: unknown) {
  let body: BodyInit | undefined,
    headers: Record<string, string> = {};
  if (payload instanceof FormData) body = payload;
  else if (payload !== undefined) {
    body = JSON.stringify(payload);
    headers = { "Content-Type": "application/json" };
  }
  return api.handle(
    new Request("http://localhost/api" + path, { method, body, headers }),
  );
}
async function create() {
  const response = await request("/shelves", "POST", {
    identifier: "TEST-" + randomUUID().slice(0, 8),
    name: "Test shelf",
    location: "Aisle 1",
  });
  assert.equal(response.status, 201);
  return (await response.json()).id as string;
}
async function upload(
  id: string,
  name: string,
  op = "analyses",
  fields: Record<string, string> = {},
) {
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(images[name] ?? Buffer.from("broken"))], {
      type: "image/png",
    }),
    "test.png",
  );
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const r = await request(`/shelves/${id}/${op}`, "POST", form);
  return { status: r.status, data: await r.json() };
}
async function calibrate(id: string) {
  const r = await upload(id, "reference", "calibration", {
    config: JSON.stringify({ roi }),
  });
  assert.equal(r.status, 200);
  return r.data;
}
async function detail(id: string) {
  return (await request("/shelves/" + id)).json();
}
const integration = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !enabled ? "TEST_DATABASE_URL required" : false }, fn);
integration(
  "shared store initialization is empty, idempotent and rejects ambiguous ownership",
  async () => {
    const { initialize } = await import("../scripts/maintenance");
    const before = await service.activeStore();
    assert.equal(before.demo, false);
    assert.deepEqual(await service.listShelves(), []);
    await initialize();
    assert.equal((await service.activeStore()).id, before.id);
    const response = await request("/shelves", "POST", {
      name: "First shelf",
      location: "Entry aisle",
    });
    assert.equal(response.status, 201);
    const shelf = await response.json();
    assert.match(shelf.identifier, /^shelf-[A-Za-z0-9_-]+$/);
    await initialize();
    assert.equal((await detail(shelf.id)).name, "First shelf");
    const other = await db.insert("stores", {
      id: randomUUID(),
      name: "Ambiguous store",
      demo: false,
      created_at: new Date(),
      updated_at: new Date(),
    });
    try {
      await assert.rejects(initialize, /Multiple stores/);
      await assert.rejects(service.activeStore, /Multiple stores/);
    } finally {
      await db.query("DELETE FROM stores WHERE id=$1", [other.id]);
    }
  },
);
integration(
  "fresh migrations and repeat execution preserve existing records",
  async () => {
    const before = await db.query("SELECT * FROM stores");
    await migration.migrate();
    assert.deepEqual(await db.query("SELECT * FROM stores"), before);
    assert.equal(
      (await db.query("SELECT * FROM shelfsense_migrations")).length,
      4,
    );
  },
);
integration(
  "detected items use boxes marked by hand when a reading has them",
  async () => {
    const id = await create();
    await calibrate(id);
    await upload(id, "full");
    const measured = await (await request(`/shelves/${id}/items`)).json();
    assert.equal(measured.marked_by_hand, false);
    const box = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 };
    await db.query(
      `UPDATE analyses SET snapshot = snapshot || $2::jsonb WHERE shelf_id=$1`,
      [id, JSON.stringify({ item_boxes: [box] })],
    );
    const marked = await (await request(`/shelves/${id}/items`)).json();
    assert.equal(marked.marked_by_hand, true);
    assert.equal(marked.photo_id, measured.photo_id);
    assert.equal(marked.boxes.length, 1);
  },
);
integration(
  "complete restocking lifecycle preserves measured stock until a new photo",
  async () => {
    const id = await create();
    assert.equal((await detail(id)).status, "Needs setup");
    await calibrate(id);
    assert.equal((await detail(id)).status, "Not checked");
    const low = await upload(id, "low");
    assert.equal(low.data.classification, "Low");
    const alert = (await detail(id)).active_alert;
    await upload(id, "empty");
    assert.equal((await detail(id)).active_alert.id, alert.id);
    assert.equal(
      (await request("/alerts/" + alert.id, "PATCH", { action: "acknowledge" }))
        .status,
      200,
    );
    let s = await detail(id);
    assert.equal(s.status, "Empty");
    assert.equal(s.active_alert.state, "Acknowledged");
    assert.equal(
      (
        await request("/alerts/" + alert.id, "PATCH", {
          action: "report_restocked",
        })
      ).status,
      422,
    );
    await upload(id, "full");
    s = await detail(id);
    assert.equal(s.status, "Full");
    assert.equal(s.active_alert, null);
    assert.equal(
      (await request("/alerts/" + alert.id, "PATCH", { action: "acknowledge" }))
        .status,
      409,
    );
    assert.equal((await request(`/shelves/${id}/analyses`)).status, 200);
    assert.equal((await request("/images/" + low.data.input.id)).status, 200);
  },
);
integration(
  "repeated Low checks keep one task, and a Low after Full opens a new one",
  async () => {
    const id = await create();
    await calibrate(id);
    await upload(id, "low");
    const first = (await detail(id)).active_alert;
    await upload(id, "low");
    const again = (await detail(id)).active_alert;
    assert.equal(again.id, first.id);
    assert.equal(
      (
        await db.query(
          "SELECT id FROM alerts WHERE shelf_id=$1 AND state IN ('Open','Acknowledged')",
          [id],
        )
      ).length,
      1,
    );
    await upload(id, "full");
    assert.equal((await detail(id)).active_alert, null);
    await upload(id, "low");
    const s = await detail(id);
    assert.equal(s.status, "Low");
    assert.notEqual(s.active_alert.id, first.id);
    assert.equal(
      (
        await db.query(
          "SELECT id FROM alerts WHERE shelf_id=$1 AND state IN ('Open','Acknowledged')",
          [id],
        )
      ).length,
      1,
    );
  },
);
integration(
  "a repeated photo reports duplicate: true and stores nothing new",
  async () => {
    const id = await create();
    await calibrate(id);
    const first = await upload(id, "low", "analyses", { ingestion: "true" });
    assert.equal(first.status, 201);
    assert.equal(first.data.duplicate, false);
    const files = (await readdir(media)).length;
    const again = await upload(id, "low", "analyses", { ingestion: "true" });
    assert.equal(again.status, 201);
    assert.equal(again.data.duplicate, true);
    assert.equal(again.data.id, first.data.id);
    assert.equal((await readdir(media)).length, files);
    const other = await upload(id, "full", "analyses", { ingestion: "true" });
    assert.equal(other.data.duplicate, false);
  },
);
integration(
  "invalid and unreliable attempts retain previous findings and tasks",
  async () => {
    const id = await create();
    await calibrate(id);
    const valid = await upload(id, "low"),
      alert = (await detail(id)).active_alert;
    assert.equal((await upload(id, "broken")).status, 422);
    assert.equal((await detail(id)).current.id, valid.data.id);
    assert.ok((await detail(id)).last_error);
    const review = await upload(id, "mismatched");
    assert.equal(review.status, 201);
    assert.equal(review.data.classification, null);
    assert.equal((await detail(id)).current.id, valid.data.id);
    assert.equal((await detail(id)).active_alert.id, alert.id);
    await calibrate(id);
    assert.equal((await detail(id)).current, null);
    assert.equal((await detail(id)).active_alert.id, alert.id);
    assert.ok((await request(`/shelves/${id}/analyses`)).status === 200);
  },
);
integration(
  "placement setup, history and review stay independent of stock tasks",
  async () => {
    const id = await create();
    await calibrate(id);
    const low = await upload(id, "low"),
      alert = (await detail(id)).active_alert;
    const version = (await detail(id)).calibration_version;
    assert.equal(
      (
        await upload(id, "low", "placement", {
          config: "{}",
          calibration_version: String(version),
        })
      ).status,
      422,
    );
    assert.equal((await detail(id)).current.id, low.data.id);
    assert.equal(
      (
        await upload(id, "full", "placement", {
          config: "{}",
          calibration_version: String(version),
        })
      ).status,
      200,
    );
    assert.equal((await detail(id)).active_alert.id, alert.id);
    assert.equal((await detail(id)).current, null);
    // Service callers retain evidence; HTTP checks compare placement without extra images.
    const historicalId = await service.analyze(
      id,
      await (
        await import("../src/server/shelf-analysis")
      ).decode(images.misplaced),
    );
    const actual = {
      data: await service.analysisOut(
        (
          await db.query("SELECT * FROM analyses WHERE id=$1", [historicalId])
        )[0],
      ),
    };
    assert.ok(actual.data);
    assert.equal(actual.data.classification, "Full");
    assert.equal(actual.data.placement_result.status, "Placement review");
    assert.equal((await detail(id)).active_alert, null);
    await upload(id, "mismatched");
    assert.equal((await detail(id)).current.id, actual.data.id);
    const dash = await (await request("/dashboard")).json();
    assert.ok(dash.attention.some((s: { id: string }) => s.id === id));
    assert.ok(dash.placement_review > 0);
    const placementCheck = await upload(id, "misplaced");
    assert.equal(placementCheck.data.classification, "Full");
    assert.equal(
      placementCheck.data.placement_result.status,
      "Placement review",
    );
    assert.equal(placementCheck.data.overlay, null);
    assert.equal(placementCheck.data.mask.role, "Mask");
    assert.equal((await detail(id)).active_alert, null);
    const retained = await upload(id, "mismatched");
    assert.equal(retained.data.outcome, "Review required");
    assert.equal((await detail(id)).current.id, placementCheck.data.id);
    const matching = await upload(id, "full");
    assert.equal(matching.data.placement_result.status, "Matches reference");
    const lowPlacement = await upload(id, "low");
    assert.equal(lowPlacement.data.classification, "Low");
    assert.equal(
      lowPlacement.data.placement_result.status,
      "Matches reference",
    );
    const emptyPlacement = await upload(id, "empty");
    assert.equal(
      emptyPlacement.data.placement_result.status,
      "Not enough evidence",
    );
    const stockAlert = (await detail(id)).active_alert.id;
    assert.ok(actual.data.overlay);
    assert.ok(actual.data.mask);
    assert.ok((await detail(id)).placement_reference);
    assert.equal(
      (await request(`/shelves/${id}/placement`, "DELETE")).status,
      200,
    );
    assert.equal((await detail(id)).placement_reference, null);
    assert.equal((await detail(id)).active_alert.id, stockAlert);
    assert.equal((await detail(id)).current, null);
    const disabled = await upload(id, "misplaced");
    assert.equal(disabled.data.placement_result, null);
    assert.equal(disabled.data.classification, "Full");
    const history = await (await request(`/shelves/${id}/analyses`)).json();
    assert.equal(
      history.find((a: { id: string }) => a.id === historicalId)
        .placement_reference.id,
      actual.data.placement_reference.id,
    );
  },
);
integration(
  "concurrent publications serialize and deduplicate by shelf/version/digest",
  async () => {
    const id = await create();
    await calibrate(id);
    const { decode } = await import("../src/server/shelf-analysis"),
      image = await decode(images.low),
      digest = createHash("sha256").update(images.low).digest("hex");
    const before = (await readdir(media)).length;
    const ids = await Promise.all(
      [1, 2, 3].map(() => service.analyze(id, image, { digest })),
    );
    assert.equal(new Set(ids).size, 1);
    assert.equal((await readdir(media)).length - before, 3);
    assert.equal(
      (await db.query("SELECT * FROM alerts WHERE shelf_id=$1", [id])).length,
      1,
    );
    await calibrate(id);
    assert.notEqual(await service.analyze(id, image, { digest }), ids[0]);
  },
);
integration(
  "stale calibration and failed persistence roll back records and generated files",
  async () => {
    const id = await create();
    await calibrate(id);
    const { decode } = await import("../src/server/shelf-analysis"),
      image = await decode(images.low);
    const before = await readdir(media);
    await assert.rejects(
      service.analyze(id, image, {
        beforePublish: async () => {
          await db.query(
            "UPDATE shelves SET calibration_version=calibration_version+1 WHERE id=$1",
            [id],
          );
        },
      }),
      { status: 409 },
    );
    assert.deepEqual((await readdir(media)).sort(), before.sort());
    assert.equal(
      (await db.query("SELECT * FROM analyses WHERE shelf_id=$1", [id])).length,
      0,
    );
    await admin.query(
      `ALTER TABLE ${schema}.alerts ADD CONSTRAINT reject_test_alert CHECK(shelf_id <> '${id}')`,
    );
    try {
      await assert.rejects(
        service.analyze(id, image, { digest: "a".repeat(64) }),
      );
    } finally {
      await admin.query(
        `ALTER TABLE ${schema}.alerts DROP CONSTRAINT reject_test_alert`,
      );
    }
    assert.deepEqual((await readdir(media)).sort(), before.sort());
    assert.equal(
      (
        await db.query("SELECT * FROM ingestion_receipts WHERE shelf_id=$1", [
          id,
        ])
      ).length,
      0,
    );
  },
);
integration(
  "same-shelf ownership and single-active-alert constraints remain enforced",
  async () => {
    const id = await create(),
      other = await create();
    await calibrate(id);
    const low = await upload(id, "low");
    await assert.rejects(
      db.query("UPDATE shelves SET reference_image_id=$1 WHERE id=$2", [
        low.data.reference.id,
        other,
      ]),
    );
    await assert.rejects(
      db.insert("alerts", {
        id: randomUUID(),
        shelf_id: id,
        zone_id: id,
        analysis_id: low.data.id,
        severity: "Low",
        state: "Open",
        first_detected_at: new Date(),
        last_detected_at: new Date(),
      }),
    );
    await assert.rejects(
      db.query("UPDATE analyses SET occupancy_ratio=1.5 WHERE id=$1", [
        low.data.id,
      ]),
    );
    assert.equal((await request("/shelves/missing")).status, 404);
    assert.equal(
      (await request(`/shelves/${id}/analyses?limit=201`)).status,
      422,
    );
    assert.equal(
      (
        await request(`/shelves/${id}/demo-analysis`, "POST", {
          sample: "../../etc/passwd",
        })
      ).status,
      404,
    );
  },
);

integration(
  "migration rejects missing history and changed checksums without losing records",
  async () => {
    const before = await db.query("SELECT * FROM stores");
    const entries = await db.query(
      "SELECT * FROM shelfsense_migrations ORDER BY version",
    );
    const entry = entries[0];
    try {
      await db.query("DELETE FROM shelfsense_migrations");
      await assert.rejects(migration.migrate(), /no migration history/);
      assert.deepEqual(await db.query("SELECT * FROM stores"), before);
      await db.query(
        "INSERT INTO shelfsense_migrations(version,checksum) VALUES($1,$2)",
        [entry.version, "changed"],
      );
      await assert.rejects(
        migration.migrate(),
        /Applied migration 0001 changed/,
      );
      await db.query("UPDATE shelfsense_migrations SET version='9999'");
      await assert.rejects(
        migration.migrate(),
        /Unsupported migration history/,
      );
      assert.deepEqual(await db.query("SELECT * FROM stores"), before);
    } finally {
      await db.query("DELETE FROM shelfsense_migrations");
      for (const entry of entries)
        await db.query(
          "INSERT INTO shelfsense_migrations(version,checksum) VALUES($1,$2)",
          [entry.version, entry.checksum],
        );
    }
  },
);
integration(
  "upload tickets validate ownership and retry calibration/placement once",
  async () => {
    const id = await create(),
      { decode } = await import("../src/server/shelf-analysis"),
      { calibrationSchema, placementSchema } = await import(
        "../src/server/validation"
      );
    const uploadId = randomUUID(),
      config = calibrationSchema.parse({ roi }),
      image = await decode(images.reference);
    await service.calibrate(id, image, config, false, {
      uploadId,
      expectedVersion: 0,
    });
    await service.calibrate(id, image, config, false, {
      uploadId,
      expectedVersion: 0,
    });
    assert.equal((await detail(id)).calibration_version, 1);
    const layoutId = randomUUID(),
      full = await decode(images.full);
    await service.configurePlacement(
      id,
      full,
      placementSchema.parse({}),
      1,
      false,
      layoutId,
    );
    await service.configurePlacement(
      id,
      full,
      placementSchema.parse({}),
      1,
      false,
      layoutId,
    );
    assert.equal((await detail(id)).calibration_version, 2);
    const uploads = await import("../src/server/upload-tickets");
    process.env.BLOB_READ_WRITE_TOKEN = "test-configured";
    process.env.UPLOAD_SIGNING_SECRET = "test-only-secret-for-validation";
    try {
      const ticket = await uploads.uploadTicket(id, "analyses");
      const verified = uploads.verifyTicket(ticket.ticket);
      assert.equal(verified.shelf, id);
      assert.equal(verified.version, 2);
      assert.throws(() => uploads.verifyTicket(ticket.ticket + "x"));
      await assert.rejects(
        uploads.uploadedBytes(ticket.ticket, randomUUID(), "analyses"),
        { status: 422 },
      );
      await assert.rejects(
        uploads.uploadedBytes(ticket.ticket, id, "calibration"),
        { status: 422 },
      );
      // The hosted stocked-photo upload gets its own ticket, bound to the
      // "stocked" operation so it cannot be replayed as the reference photo.
      const stocked = await uploads.uploadTicket(id, "stocked");
      assert.equal(stocked.storage, "blob");
      assert.equal(uploads.verifyTicket(stocked.ticket).operation, "stocked");
      assert.notEqual(stocked.pathname, ticket.pathname);
      await assert.rejects(
        uploads.uploadedBytes(stocked.ticket, id, "calibration"),
        { status: 422 },
      );
      await assert.rejects(uploads.uploadTicket(id, "bogus"), { status: 422 });
    } finally {
      delete process.env.BLOB_READ_WRITE_TOKEN;
      delete process.env.UPLOAD_SIGNING_SECRET;
    }
  },
);
integration(
  "demo reset removes pure demo shelves while preserving user uploads and shelves",
  async () => {
    const { resetDemo } = await import("../scripts/maintenance");
    const { decode } = await import("../src/server/shelf-analysis");
    const { calibrationSchema } = await import("../src/server/validation");
    const emptyDemo = await service.createShelf(
      {
        identifier: "DEMO-EMPTY-" + randomUUID().slice(0, 8),
        name: "Unconfigured demo shelf",
        location: "Aisle 1",
      },
      true,
    );
    const pureDemo = await service.createShelf(
      {
        identifier: "DEMO-PURE-" + randomUUID().slice(0, 8),
        name: "Pure demo shelf",
        location: "Aisle 1",
      },
      true,
    );
    const mixedDemo = await service.createShelf(
      {
        identifier: "DEMO-USER-" + randomUUID().slice(0, 8),
        name: "Mixed demo shelf",
        location: "Aisle 1",
      },
      true,
    );
    const sampleShelf = await service.createShelf(
      {
        identifier: "sample-" + randomUUID().slice(0, 8),
        name: "Presentation sample shelf",
        location: "Aisle 1",
      },
      true,
    );
    const userShelfId = await create();
    const reference = await decode(images.reference);
    const low = await decode(images.low);
    const config = calibrationSchema.parse({ roi });
    await service.calibrate(pureDemo.id, reference, config, true);
    await service.analyze(pureDemo.id, low, {
      demo: true,
      saveEvidence: false,
    });
    await service.calibrate(mixedDemo.id, reference, config, true);
    await service.analyze(mixedDemo.id, low, {
      demo: true,
      saveEvidence: false,
    });
    await upload(mixedDemo.id, "low");
    const beforeMixed = await detail(mixedDemo.id);
    await calibrate(userShelfId);
    await upload(userShelfId, "full");
    const pureKeys = (
      await db.query("SELECT storage_key FROM image_assets WHERE shelf_id=$1", [
        pureDemo.id,
      ])
    ).map((row) => row.storage_key as string);
    const preservedKeys = (
      await db.query(
        "SELECT storage_key FROM image_assets WHERE shelf_id IN ($1,$2)",
        [mixedDemo.id, userShelfId],
      )
    ).map((row) => row.storage_key as string);
    assert.ok(pureKeys.length > 0);
    assert.ok(preservedKeys.length > 0);
    await resetDemo();
    assert.equal(
      (await request(`/shelves/${sampleShelf.id}`)).status,
      200,
      "presentation sample shelves belong to `npm run sample-data`",
    );
    assert.equal((await request(`/shelves/${emptyDemo.id}`)).status, 404);
    assert.equal((await request(`/shelves/${pureDemo.id}`)).status, 404);
    assert.equal(
      (await detail(mixedDemo.id)).current.id,
      beforeMixed.current.id,
    );
    assert.equal((await detail(userShelfId)).status, "Full");
    const remainingFiles = new Set(await readdir(media));
    for (const key of pureKeys) assert.equal(remainingFiles.has(key), false);
    for (const key of preservedKeys)
      assert.equal(remainingFiles.has(key), true);
    assert.equal(
      (
        await db.query("SELECT * FROM shelves WHERE id IN ($1,$2)", [
          emptyDemo.id,
          pureDemo.id,
        ])
      ).length,
      0,
    );
    assert.equal(
      (await db.query("SELECT * FROM shelves WHERE id=$1", [mixedDemo.id]))
        .length,
      1,
    );
    assert.equal(
      (await db.query("SELECT * FROM shelves WHERE id=$1", [userShelfId]))
        .length,
      1,
    );
  },
);

integration(
  "deleting a shelf removes its history, tasks, receipts and photos only",
  async () => {
    const id = await create();
    const other = await create();
    const shelf = await calibrate(id);
    const result = await upload(id, "low", "analyses", { ingestion: "true" });
    assert.equal(result.status, 201);
    const assets = await db.query(
      "SELECT id,storage_key FROM image_assets WHERE shelf_id=$1",
      [id],
    );
    assert.ok(assets.length > 1);
    assert.equal((await request(`/shelves/${id}`, "DELETE")).status, 200);
    for (const table of [
      "image_assets",
      "analyses",
      "alerts",
      "ingestion_receipts",
    ])
      assert.equal(
        (await db.query(`SELECT * FROM ${table} WHERE shelf_id=$1`, [id]))
          .length,
        0,
      );
    assert.equal((await request(`/shelves/${id}`)).status, 404);
    assert.equal((await request(`/shelves/${id}`, "DELETE")).status, 404);
    assert.equal((await request(`/images/${shelf.reference.id}`)).status, 404);
    assert.equal((await request(`/shelves/${other}`)).status, 200);
    const files = await readdir(media);
    for (const asset of assets) assert.ok(!files.includes(asset.storage_key));
  },
);

integration(
  "deletion during processing prevents publication and cleans generated photos",
  async () => {
    const id = await create();
    await calibrate(id);
    const { decode } = await import("../src/server/shelf-analysis");
    const before = new Set(await readdir(media));
    const owned = await db.query(
      "SELECT storage_key FROM image_assets WHERE shelf_id=$1",
      [id],
    );
    await assert.rejects(
      service.analyze(id, await decode(images.low), {
        beforePublish: async () => {
          assert.equal((await request(`/shelves/${id}`, "DELETE")).status, 200);
        },
      }),
      /Shelf not found/,
    );
    for (const asset of owned) before.delete(asset.storage_key);
    assert.deepEqual(new Set(await readdir(media)), before);
  },
);

integration("health reports a fully migrated schema as ready", async () => {
  const response = await request("/health");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    api: "ready",
    database: "ready",
    schema: "ready",
  });
});

integration(
  "health returns 503 and lists a migration missing from the journal",
  async () => {
    const [row] = await db.query(
      "SELECT version, checksum FROM shelfsense_migrations WHERE version='0002'",
    );
    await db.query("DELETE FROM shelfsense_migrations WHERE version='0002'");
    try {
      const response = await request("/health");
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        api: "ready",
        database: "ready",
        schema: "outdated",
        missing_migrations: ["0002"],
      });
    } finally {
      await db.query(
        "INSERT INTO shelfsense_migrations(version,checksum) VALUES($1,$2)",
        [row.version, row.checksum],
      );
    }
  },
);

integration(
  "health returns 503 outdated when the journal table is absent",
  async () => {
    await db.query(
      "ALTER TABLE shelfsense_migrations RENAME TO shelfsense_migrations_hidden",
    );
    try {
      const response = await request("/health");
      assert.equal(response.status, 503);
      const body = await response.json();
      assert.equal(body.schema, "outdated");
      assert.deepEqual(body.missing_migrations, [
        "0001",
        "0002",
        "0003",
        "0004",
      ]);
      assert.doesNotMatch(
        JSON.stringify(body),
        /shelfsense_migrations|relation/,
      );
    } finally {
      await db.query(
        "ALTER TABLE shelfsense_migrations_hidden RENAME TO shelfsense_migrations",
      );
    }
  },
);
async function setup(
  id: string,
  options: { stocked?: string; reference?: string; roi?: object } = {},
) {
  const form = new FormData(),
    blob = (name: string) =>
      new Blob([new Uint8Array(images[name])], { type: "image/png" });
  form.append("file", blob(options.reference ?? "reference"), "ref.png");
  if (options.stocked) form.append("stocked", blob(options.stocked), "s.png");
  form.append("config", JSON.stringify({ roi: options.roi ?? roi }));
  const r = await request(`/shelves/${id}/calibration`, "POST", form);
  return { status: r.status, data: await r.json() };
}
integration(
  "writes sent by another website are refused before they change anything",
  async () => {
    const before = (await service.listShelves()).length;
    const send = (headers: Record<string, string>) =>
      api.handle(
        new Request("http://localhost/api/shelves", {
          method: "POST",
          // text/plain keeps this a "simple" request that needs no preflight.
          headers: { "Content-Type": "text/plain", ...headers },
          body: JSON.stringify({ name: "Planted", location: "Anywhere" }),
        }),
      );
    const crossSite: Record<string, string>[] = [
      { "Sec-Fetch-Site": "cross-site" },
      { Origin: "https://evil.example" },
    ];
    for (const headers of crossSite) {
      const refused = await send(headers);
      assert.equal(refused.status, 403);
      assert.match((await refused.json()).detail, /another website/);
    }
    assert.equal((await service.listShelves()).length, before);
    const allowed = await send({ "Sec-Fetch-Site": "same-origin" });
    assert.equal(allowed.status, 201);
    await service.deleteShelf((await allowed.json()).id);
    // Reads stay open, and so do clients that send neither header.
    const read = await api.handle(
      new Request("http://localhost/api/shelves", {
        headers: { "Sec-Fetch-Site": "cross-site" },
      }),
    );
    assert.equal(read.status, 200);
  },
);
integration(
  "setup with a stocked photo scales thresholds; without one keeps defaults",
  async () => {
    const plain = await create();
    const a = await setup(plain);
    assert.equal(a.status, 200);
    assert.equal(a.data.settings.empty_threshold, EMPTY_LEVEL);
    assert.equal(a.data.settings.full_threshold, FULL_LEVEL);
    assert.equal(a.data.settings.stocked_coverage, null);
    const scaled = await create();
    const b = await setup(scaled, { stocked: "full" });
    assert.equal(b.status, 200);
    const f = b.data.settings.stocked_coverage;
    assert.ok(f > 0.05 && f <= 1);
    assert.ok(Math.abs(b.data.settings.full_threshold - FULL_LEVEL * f) < 1e-9);
    assert.ok(
      Math.abs(b.data.settings.empty_threshold - EMPTY_LEVEL * f) < 1e-9,
    );
    assert.equal(b.data.calibration_version, 1);
    const check = await upload(scaled, "low");
    assert.equal(check.status, 201);
    assert.equal(check.data.classification, "Low");
  },
);
integration(
  "setup rejects a stocked photo that matches the empty one or has wrong framing",
  async () => {
    const id = await create();
    const files = (await readdir(media)).length;
    const same = await setup(id, { stocked: "empty" });
    assert.equal(same.status, 422);
    assert.match(
      same.data.detail ?? same.data.error ?? JSON.stringify(same.data),
      /looks the same as the empty one/,
    );
    const framing = await setup(id, { stocked: "mismatched" });
    assert.equal(framing.status, 422);
    assert.equal((await detail(id)).calibration_version, 0);
    assert.equal((await readdir(media)).length, files);
  },
);
integration(
  "re-setup without a stocked photo keeps calibrated thresholds only for the same photo and area",
  async () => {
    const id = await create();
    const first = await setup(id, { stocked: "full" });
    const kept = await setup(id);
    assert.equal(kept.data.calibration_version, 2);
    assert.equal(
      kept.data.settings.full_threshold,
      first.data.settings.full_threshold,
    );
    assert.equal(
      kept.data.settings.stocked_coverage,
      first.data.settings.stocked_coverage,
    );
    const moved = await setup(id, { roi: { x: 0, y: 0, width: 1, height: 1 } });
    assert.equal(moved.data.settings.full_threshold, FULL_LEVEL);
    assert.equal(moved.data.settings.stocked_coverage, null);
  },
);
integration(
  "a calibration measured by an older algorithm asks for setup instead of guessing",
  async () => {
    const id = await create();
    const first = await setup(id, { stocked: "full" });
    assert.match(
      first.data.settings.stocked_algorithm,
      /^empty-reference-lab\//,
    );
    await db.query(
      'UPDATE zones SET settings = settings || \'{"stocked_algorithm":"empty-reference-lab/1.1"}\'::jsonb WHERE shelf_id=$1',
      [id],
    );
    // Reported before any photo is wasted, in both the detail and list views.
    assert.equal((await detail(id)).setup_outdated, true);
    const list = await (await request("/shelves")).json();
    assert.equal(
      list.find((s: { id: string }) => s.id === id).setup_outdated,
      true,
    );
    const stale = await upload(id, "low");
    assert.equal(stale.status, 201);
    assert.equal(stale.data.outcome, "Needs setup");
    assert.match(JSON.stringify(stale.data.warnings), /Run setup again/);
    // Re-saving without a stocked photo must not carry the stale thresholds.
    const again = await setup(id);
    assert.equal(again.data.settings.stocked_coverage, null);
    assert.equal(again.data.settings.full_threshold, FULL_LEVEL);
    assert.equal((await detail(id)).setup_outdated, false);
  },
);
integration(
  "an alert left open by an outdated setup clears after setup and a Full photo",
  async () => {
    const id = await create();
    await setup(id, { stocked: "full" });
    await upload(id, "low");
    const alert = (await detail(id)).active_alert;
    await db.query(
      'UPDATE zones SET settings = settings || \'{"stocked_algorithm":"empty-reference-lab/1.1"}\'::jsonb WHERE shelf_id=$1',
      [id],
    );
    await upload(id, "full");
    assert.equal((await detail(id)).active_alert.id, alert.id);
    await setup(id, { stocked: "full" });
    await upload(id, "full");
    const s = await detail(id);
    assert.equal(s.status, "Full");
    assert.equal(s.active_alert, null);
  },
);

integration(
  "POST /api/shelves/[id]/calibration reuses reference without duplicating media and matches batched views",
  async () => {
    const id = await create();

    // Uncalibrated shelf cannot reuse a missing reference.
    const missing = await request(`/shelves/${id}/calibration`, "POST", {
      config: { roi },
      reuse_reference: true,
    });
    assert.equal(missing.status, 422);

    const first = await setup(id, { stocked: "full" });
    assert.equal(first.status, 200);
    const firstDetail = await detail(id);
    const firstRefId = firstDetail.reference_image_id;
    const firstVersion = firstDetail.calibration_version;
    const filesBefore = (await readdir(media)).length;

    // Stale expected_version rejects concurrent ROI update.
    const conflict = await request(`/shelves/${id}/calibration`, "POST", {
      config: { roi: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
      reuse_reference: true,
      expected_version: firstVersion - 1,
    });
    assert.equal(conflict.status, 409);

    // Reusing reference bumps version, keeps the asset ID, and avoids duplicate files.
    const reused = await request(`/shelves/${id}/calibration`, "POST", {
      config: { roi: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
      reuse_reference: true,
      expected_version: firstVersion,
    });
    assert.equal(reused.status, 200);
    const reusedBody = await reused.json();
    assert.equal(reusedBody.calibration_version, firstVersion + 1);
    assert.equal(reusedBody.reference_image_id, firstRefId);
    const filesAfter = (await readdir(media)).length;
    assert.equal(filesAfter, filesBefore);

    // Stock analysis on reused reference succeeds and hydrates batched endpoints identically.
    const check = await upload(id, "low");
    assert.equal(check.status, 201);

    const shelvesRes = await request("/shelves");
    assert.equal(shelvesRes.status, 200);
    const shelvesList = await shelvesRes.json();
    const listed = shelvesList.find((item: { id: string }) => item.id === id);
    const updatedDetail = await detail(id);
    assert.ok(listed);
    assert.equal(listed.calibration_version, updatedDetail.calibration_version);
    assert.equal(listed.status, updatedDetail.status);
    assert.equal(listed.latest_analysis?.id, updatedDetail.latest_analysis?.id);

    const analysesRes = await request(`/shelves/${id}/analyses`);
    assert.equal(analysesRes.status, 200);
    const analysesList = await analysesRes.json();
    assert.ok(Array.isArray(analysesList));
    assert.equal(analysesList.length, 1);
    assert.equal(analysesList[0].image?.id, check.data.image?.id);

    const alertsRes = await request("/alerts");
    assert.equal(alertsRes.status, 200);
    const alertsList = await alertsRes.json();
    assert.ok(Array.isArray(alertsList));
    const shelfAlert = alertsList.find(
      (item: { shelf_id: string }) => item.shelf_id === id,
    );
    assert.equal(shelfAlert?.id, updatedDetail.active_alert?.id);
  },
);

integration(
  "decode failures during calibration and placement do not set last_error or Review required",
  async () => {
    const id = await create();
    await calibrate(id);
    const before = await detail(id);
    assert.equal(before.last_error, null);

    const calRes = await upload(id, "broken", "calibration", {
      config: JSON.stringify({ roi }),
    });
    assert.equal(calRes.status, 422);

    const placeRes = await upload(id, "broken", "placement");
    assert.equal(placeRes.status, 422);

    const after = await detail(id);
    assert.equal(after.status, before.status);
    assert.equal(after.last_error, null);
    assert.equal(after.calibration_version, before.calibration_version);
  },
);

integration(
  "GET /media/[filename] returns 404 when the local media file is missing",
  async () => {
    const id = await create();
    await calibrate(id);
    const d = await detail(id);
    const urlPath = new URL(d.reference.url, "http://localhost").pathname;
    const filename = urlPath.split("/").pop()!;
    const rows = await db.query(
      "SELECT storage_key FROM image_assets WHERE id=$1",
      [d.reference.id],
    );
    const { join } = await import("node:path");
    await rm(join(media, rows[0].storage_key as string));

    const { GET: mediaGet } = await import("../src/app/media/[filename]/route");
    const res = await mediaGet(new Request(`http://localhost${urlPath}`), {
      params: Promise.resolve({ filename }),
    });
    assert.equal(res.status, 404);
  },
);
