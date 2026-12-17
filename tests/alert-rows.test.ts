import { test } from "node:test";
import assert from "node:assert/strict";
import { age, alertRows } from "../src/components/alert-rows";
import type { OverviewShelf, OverviewZone } from "../src/components/api-client";

const zone = (
  id: string,
  classification: "Full" | "Low" | "Empty",
  name = id,
): OverviewZone => ({
  id,
  name,
  status: classification,
  classification,
  percent_of_full: classification === "Empty" ? 0 : 20,
  checked_at: "2026-12-17T10:00:00Z",
  misplaced: false,
  active_alert:
    classification === "Full"
      ? null
      : {
          id: `alert-${id}`,
          severity: classification,
          first_detected_at: "2026-12-16T10:00:00Z",
          last_detected_at: "2026-12-17T10:00:00Z",
        },
});

const shelf = (
  id: string,
  zones: OverviewZone[],
  extra: Partial<OverviewShelf> = {},
): OverviewShelf => ({
  id,
  identifier: id,
  name: `Shelf ${id}`,
  location: `Aisle ${id}`,
  reference: { id: "r" },
  setup_outdated: false,
  last_error: null,
  current: { id: "c", classification: "Full" },
  latest_attempt: { id: "c", outcome: "Valid" },
  active_alert: null,
  demo: false,
  zones,
  ...extra,
});

const shelves = [
  shelf("a", [zone("a1", "Low")]),
  shelf("b", [zone("b1", "Empty", "Level 1"), zone("b2", "Full", "Level 2")], {
    demo: true,
  }),
  shelf("c", [zone("c1", "Full")], { setup_outdated: true }),
];
const resolved = [
  {
    id: "old",
    shelf_id: "b",
    shelf_name: "Shelf b",
    zone_name: "Level 2",
    location: "Aisle b",
    severity: "Low",
    resolved_at: "2026-12-15T10:00:00Z",
    last_detected_at: "2026-12-14T10:00:00Z",
  },
];

test("open lists Empty before Low and links each row to its shelf", () => {
  const { open } = alertRows(shelves, resolved);
  assert.deepEqual(
    open.map((row) => [row.title, row.badge, row.href]),
    [
      ["Shelf b · Level 1", "Empty", "/shelves/b"],
      ["Shelf a", "Low", "/shelves/a"],
    ],
  );
  assert.equal(open[0].location, "Aisle b");
  assert.equal(open[0].sample, true);
  assert.equal(open[1].sample, false);
});

test("empty and low split the open rows", () => {
  const rows = alertRows(shelves, resolved);
  assert.deepEqual(
    rows.empty.map((row) => row.badge),
    ["Empty"],
  );
  assert.deepEqual(
    rows.low.map((row) => row.badge),
    ["Low"],
  );
});

test("review holds problems that are not stock levels", () => {
  const { review } = alertRows(shelves, resolved);
  assert.deepEqual(
    review.map((row) => [row.title, row.note, row.href]),
    [["Shelf c", "Setup needs updating", "/shelves/c/setup"]],
  );
});

test("resolved rows are dated by when they were resolved", () => {
  const [row] = alertRows(shelves, resolved).resolved;
  assert.equal(row.title, "Shelf b · Level 2");
  assert.equal(row.at, "2026-12-15T10:00:00Z");
  assert.equal(row.href, "/shelves/b");
});

test("age is short and never negative", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  assert.equal(age("2026-12-17T11:59:40Z", now), "Just now");
  assert.equal(age("2026-12-17T12:05:00Z", now), "Just now");
  assert.equal(age("2026-12-17T11:15:00Z", now), "45 min ago");
  assert.equal(age("2026-12-17T07:00:00Z", now), "5 h ago");
  assert.equal(age("2026-12-06T12:00:00Z", now), "11 d ago");
});
