import { test } from "node:test";
import assert from "node:assert/strict";
import {
  splitIntoRows,
  zoneProblem,
  type DraftZone,
} from "../src/components/zone-geometry";

const zone = (name: string, roi: DraftZone["roi"], id?: string): DraftZone => ({
  key: name,
  id,
  name,
  roi,
});
const area = { x: 0.1, y: 0.2, width: 0.8, height: 0.6 };

test("splitIntoRows divides the outlined area into equal stacked rows", () => {
  const rows = splitIntoRows([zone("Row 1", area)], 3);
  assert.deepEqual(
    rows.map((z) => z.name),
    ["Row 1", "Row 2", "Row 3"],
  );
  for (const [i, row] of rows.entries()) {
    assert.equal(row.roi!.x, 0.1);
    assert.equal(row.roi!.width, 0.8);
    assert.ok(Math.abs(row.roi!.y - (0.2 + 0.2 * i)) < 1e-9);
    assert.ok(Math.abs(row.roi!.height - 0.2) < 1e-9);
  }
  assert.equal(zoneProblem(rows), null);
});

test("splitIntoRows covers all drawn zones and keeps existing ids and names", () => {
  const before = [
    zone("Cereal", { x: 0.1, y: 0.1, width: 0.4, height: 0.3 }, "a"),
    zone("Oats", { x: 0.3, y: 0.5, width: 0.6, height: 0.4 }, "b"),
    zone("New", null),
  ];
  const rows = splitIntoRows(before, 2);
  assert.deepEqual(
    rows.map((z) => [z.id, z.name]),
    [
      ["a", "Cereal"],
      ["b", "Oats"],
    ],
  );
  assert.ok(Math.abs(rows[0].roi!.x - 0.1) < 1e-9);
  assert.ok(Math.abs(rows[0].roi!.width - 0.8) < 1e-9);
  assert.ok(Math.abs(rows[1].roi!.y + rows[1].roi!.height - 0.9) < 1e-9);
  assert.equal(before[0].roi!.width, 0.4);
});

test("splitIntoRows uses the whole photo when nothing is drawn yet", () => {
  assert.deepEqual(splitIntoRows([zone("Row 1", null)], 1)[0].roi, {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });
});

test("splitIntoRows never gives two rows the same name", () => {
  const rows = splitIntoRows([zone("Row 2", area, "a")], 2);
  assert.deepEqual(
    rows.map((z) => z.name),
    ["Row 2", "Row 3"],
  );
});

test("zoneProblem explains what stops a setup from being saved", () => {
  assert.equal(
    zoneProblem([zone("Row 1", null)]),
    "Draw Row 1 on the photo, or remove it.",
  );
  assert.equal(zoneProblem([zone(" ", area)]), "Give every zone a name.");
  assert.equal(
    zoneProblem([
      zone("Snacks", { x: 0, y: 0, width: 1, height: 0.5 }),
      zone("snacks", { x: 0, y: 0.5, width: 1, height: 0.5 }),
    ]),
    "Give each zone a different name.",
  );
  assert.equal(
    zoneProblem([zone("Top", area), zone("Bottom", area)]),
    "Top and Bottom overlap. Move or resize one of them.",
  );
});
