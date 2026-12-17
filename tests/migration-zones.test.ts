import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

// Runs the real SQL files against a disposable schema holding pre-zone data.
const target = process.env.TEST_DATABASE_URL;
const skip = target ? false : "TEST_DATABASE_URL required";
const schema = "test_" + randomUUID().replaceAll("-", "");
let db: Client;
const run = async (version: string) =>
  db.query(await readFile(`migrations/${version}.sql`, "utf8"));
const rows = async (text: string, values: unknown[] = []) =>
  (await db.query(text, values)).rows;

before(async () => {
  if (!target) return;
  db = new Client({ connectionString: target });
  await db.connect();
  await db.query(`CREATE SCHEMA ${schema}`);
  await db.query(`SET search_path TO ${schema}`);
  await run("0001");
  await run("0002");
  await db.query(`
    INSERT INTO stores VALUES ('store', 'Store', NULL, false, now(), now());
    INSERT INTO shelves (id, store_id, identifier, name, location, category, settings, calibration_version, created_at, updated_at) VALUES
      ('old', 'store', 'cereal', 'Cereal', 'Aisle 1', 'Food', '{"empty_threshold":0.055,"full_threshold":0.375,"stocked_coverage":0.5}', 3, now(), now()),
      ('plain', 'store', 'tea', 'Tea', 'Aisle 2', NULL, '{"empty_threshold":0.15,"full_threshold":0.6}', 1, now(), now()),
      ('custom', 'store', 'jam', 'Jam', 'Aisle 3', NULL, '{"empty_threshold":0.2,"full_threshold":0.7}', 1, now(), now()),
      ('fresh', 'store', 'new', 'Unconfigured', 'Aisle 4', NULL, '{}', 0, now(), now());
    INSERT INTO image_assets VALUES
      ('ref', 'old', 'ref.png', 'image/png', 10, 10, 1, 'Reference', false, now()),
      ('photo', 'old', 'photo.png', 'image/png', 10, 10, 1, 'Input', false, now());
    UPDATE shelves SET reference_image_id='ref', roi='{"x":0.1,"y":0.2,"width":0.5,"height":0.6}', last_error='earlier problem' WHERE id='old';
    INSERT INTO analyses (id, shelf_id, input_image_id, reference_image_id, outcome, classification, occupancy_ratio, warnings, algorithm_version, calibration_version, snapshot, duration_ms, created_at)
      VALUES ('check', 'old', 'photo', 'ref', 'Valid', 'Low', 0.1, '[]', 'v', 3, '{}', 1, now());
    UPDATE shelves SET latest_valid_analysis_id='check' WHERE id='old';
    INSERT INTO alerts (id, shelf_id, analysis_id, severity, state, first_detected_at, last_detected_at)
      VALUES ('task', 'old', 'check', 'Low', 'Open', now(), now());
    INSERT INTO ingestion_receipts VALUES ('old', 3, repeat('a', 64), 'check');
  `);
  await run("0003");
  await run("0004");
});
after(async () => {
  if (!target) return;
  await db.query(`DROP SCHEMA ${schema} CASCADE`);
  await db.end();
});

test(
  "each shelf keeps its id, name, photos and calibration version",
  { skip },
  async () => {
    assert.deepEqual(
      await rows(
        "SELECT identifier, name, location, category, reference_image_id, calibration_version, last_error FROM shelves WHERE id='old'",
      ),
      [
        {
          identifier: "cereal",
          name: "Cereal",
          location: "Aisle 1",
          category: "Food",
          reference_image_id: "ref",
          calibration_version: 3,
          last_error: "earlier problem",
        },
      ],
    );
    assert.equal((await rows("SELECT id FROM shelves")).length, 4);
  },
);

test(
  "each shelf becomes one zone with the same id and its monitored area",
  { skip },
  async () => {
    assert.deepEqual(
      await rows(
        "SELECT id, shelf_id, name, position, roi, latest_valid_analysis_id, archived_at FROM zones WHERE id='old'",
      ),
      [
        {
          id: "old",
          shelf_id: "old",
          name: "Row 1",
          position: 0,
          roi: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 },
          latest_valid_analysis_id: "check",
          archived_at: null,
        },
      ],
    );
    assert.deepEqual(
      (await rows("SELECT id FROM zones WHERE id = shelf_id ORDER BY id")).map(
        (r) => r.id,
      ),
      ["custom", "fresh", "old", "plain"],
    );
  },
);

test(
  "history, the open alert and the dedup receipt stay attached",
  { skip },
  async () => {
    assert.deepEqual(
      await rows("SELECT id, shelf_id, zone_id, classification FROM analyses"),
      [{ id: "check", shelf_id: "old", zone_id: "old", classification: "Low" }],
    );
    assert.deepEqual(
      await rows("SELECT id, shelf_id, zone_id, state FROM alerts"),
      [{ id: "task", shelf_id: "old", zone_id: "old", state: "Open" }],
    );
    assert.deepEqual(
      await rows("SELECT shelf_id, analysis_id FROM ingestion_receipts"),
      [{ shelf_id: "old", analysis_id: "check" }],
    );
  },
);

test(
  "saved thresholds are on the 30% rule, custom ones untouched",
  { skip },
  async () => {
    const settings = async (id: string) =>
      (await rows("SELECT settings FROM zones WHERE id=$1", [id]))[0].settings;
    assert.ok(Math.abs((await settings("old")).full_threshold - 0.15) < 1e-9);
    assert.ok(Math.abs((await settings("old")).empty_threshold - 0.055) < 1e-9);
    assert.deepEqual(await settings("plain"), {
      empty_threshold: 0.11,
      full_threshold: 0.3,
    });
    assert.deepEqual(await settings("custom"), {
      empty_threshold: 0.2,
      full_threshold: 0.7,
    });
  },
);

test(
  "one active alert per zone, and two zones of a shelf can each have one",
  { skip },
  async () => {
    const alert = (id: string, zone: string, analysis: string) =>
      db.query(
        "INSERT INTO alerts (id, shelf_id, zone_id, analysis_id, severity, state, first_detected_at, last_detected_at) VALUES ($1,'old',$2,$3,'Low','Open',now(),now())",
        [id, zone, analysis],
      );
    await assert.rejects(
      alert("dupe", "old", "check"),
      /one_active_alert_per_zone/,
    );
    await db.query(`
    INSERT INTO zones (id, shelf_id, name, position, settings, created_at, updated_at) VALUES ('second', 'old', 'Row 2', 1, '{}', now(), now());
    INSERT INTO analyses (id, shelf_id, zone_id, input_image_id, reference_image_id, outcome, classification, occupancy_ratio, warnings, algorithm_version, calibration_version, snapshot, duration_ms, created_at)
      VALUES ('check2', 'old', 'second', 'photo', 'ref', 'Valid', 'Low', 0.1, '[]', 'v', 3, '{}', 1, now());
  `);
    await alert("task2", "second", "check2");
  },
);

test("records cannot point across shelves or zones", { skip }, async () => {
  await assert.rejects(
    db.query("UPDATE shelves SET reference_image_id='ref' WHERE id='plain'"),
    /shelf_reference_ownership/,
  );
  await assert.rejects(
    db.query(
      "UPDATE zones SET latest_valid_analysis_id='check2' WHERE id='old'",
    ),
    /zone_analysis_ownership/,
  );
  await assert.rejects(
    db.query(`INSERT INTO analyses (id, shelf_id, zone_id, input_image_id, outcome, warnings, algorithm_version, calibration_version, snapshot, duration_ms, created_at)
      VALUES ('bad', 'old', 'plain', 'photo', 'Needs setup', '[]', 'v', 3, '{}', 1, now())`),
    /analysis_zone_ownership/,
  );
});
