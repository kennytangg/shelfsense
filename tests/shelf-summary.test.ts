import { test } from "node:test";
import assert from "node:assert/strict";
import type { Shelf } from "../src/components/api-client";
import {
  filterShelves,
  isShelfStatus,
  needsRestocking,
  sortByUrgency,
  summarizeShelves,
} from "../src/components/shelf-summary";

const shelf = (name: string, fields: Partial<Shelf> = {}): Shelf =>
  ({
    id: name,
    name,
    identifier: name.toUpperCase(),
    location: "Aisle 1",
    reference: { id: "ref" },
    current: null,
    active_alert: null,
    last_error: null,
    latest_attempt: null,
    ...fields,
  }) as Shelf;
const measured = (classification: string) =>
  ({ id: "a", classification }) as Shelf["current"];
const alert = { id: "alert" } as Shelf["active_alert"];

const shelves = [
  shelf("full", { current: measured("Full") }),
  shelf("empty", { current: measured("Empty"), active_alert: alert }),
  shelf("low", { current: measured("Low"), active_alert: alert }),
  shelf("fresh"),
  shelf("unset", { reference: null }),
];

test("summarizeShelves counts stock states", () => {
  assert.deepEqual(summarizeShelves(shelves), {
    total: 5,
    full: 1,
    low: 1,
    empty: 1,
  });
});

test("filterShelves combines stock status and search", () => {
  const names = (list: Shelf[]) => list.map((s) => s.name);
  assert.deepEqual(names(filterShelves(shelves, { status: "Empty" })), [
    "empty",
  ]);
  assert.deepEqual(names(filterShelves(shelves, { search: " LOW " })), ["low"]);
  assert.deepEqual(
    names(filterShelves(shelves, { status: "Full", search: "low" })),
    [],
  );
});

test("a Low or Empty shelf needs restocking even when its task was closed by a past restock report", () => {
  assert.equal(
    needsRestocking(shelf("reported", { current: measured("Low") })),
    true,
  );
  assert.equal(
    needsRestocking(shelf("full", { current: measured("Full") })),
    false,
  );
  assert.equal(needsRestocking(shelf("fresh")), false);
});

test("only stock statuses are valid URL filters", () => {
  for (const status of ["Empty", "Low", "Full"])
    assert.equal(isShelfStatus(status), true);
  for (const old of ["Not checked", "Needs setup", undefined])
    assert.equal(isShelfStatus(old), false);
});

test("sortByUrgency puts unresolved empty shelves first without mutating input", () => {
  const copy = [...shelves];
  assert.deepEqual(
    sortByUrgency(shelves).map((s) => s.name),
    ["empty", "low", "fresh", "unset", "full"],
  );
  assert.deepEqual(shelves, copy);
});
