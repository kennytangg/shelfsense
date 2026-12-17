import { test } from "node:test";
import assert from "node:assert/strict";
import { historyRows, stockedPercent } from "../src/components/history-rows";

const check = (id: string, ratio: number | null, zone = "a", version = 1) => ({
  id,
  zone_id: zone,
  calibration_version: version,
  classification: ratio === null ? null : "Full",
  occupancy_ratio: ratio,
  snapshot: { settings: { stocked_coverage: 0.5 } },
});

test("a reading is a whole percentage of the full photo, capped at 100", () => {
  assert.equal(stockedPercent(0.205, 0.5), 41);
  assert.equal(stockedPercent(0.9, 0.5), 100);
  assert.equal(stockedPercent(0.2, null), null);
  assert.equal(stockedPercent(null, 0.5), null);
});

test("each row is compared with the valid check before it", () => {
  const rows = historyRows([
    check("c", 0.43),
    check("b", 0.205),
    check("a", 0.2),
  ]);
  assert.deepEqual(
    rows.map((r) => [r.analysis.id, r.percent, r.change, r.first]),
    [
      ["c", 86, 45, false],
      ["b", 41, 1, false],
      ["a", 40, null, true],
    ],
  );
});

test("unreadable photos are skipped over, and have no percentage", () => {
  const rows = historyRows([
    check("c", 0.3),
    check("b", null),
    check("a", 0.2),
  ]);
  assert.equal(rows[0].change, 20);
  assert.deepEqual([rows[1].percent, rows[1].change], [null, null]);
});

test("other zones and earlier setups are not compared with", () => {
  const rows = historyRows([
    check("c", 0.3, "a", 2),
    check("b", 0.1, "b", 2),
    check("a", 0.2, "a", 1),
  ]);
  assert.deepEqual(
    rows.map((r) => r.first),
    [true, true, true],
  );
});
