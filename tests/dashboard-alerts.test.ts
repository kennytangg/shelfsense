import {
  newProblems,
  priorityList,
  problemKeys,
} from "../src/components/dashboard-alerts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { OverviewShelf, OverviewZone } from "../src/components/api-client";
import {
  alertSnapshot,
  newAlerts,
  problemItems,
  restockingItems,
} from "../src/components/dashboard-alerts";

const alert = (id: string, severity: string, last = "2026-01-02") => ({
  id,
  severity,
  first_detected_at: "2026-01-01",
  last_detected_at: last,
});
const zone = (
  name: string,
  fields: Partial<OverviewZone> = {},
): OverviewZone => ({
  id: name,
  name,
  status: "Full",
  classification: "Full",
  percent_of_full: 100,
  checked_at: "2026-01-02",
  active_alert: null,
  misplaced: false,
  ...fields,
});
const low = (name: string, id = name, last = "2026-01-02") =>
  zone(name, {
    status: "Low",
    classification: "Low",
    active_alert: alert(id, "Low", last),
  });
const empty = (name: string, id = name) =>
  zone(name, {
    status: "Empty",
    classification: "Empty",
    active_alert: alert(id, "Empty"),
  });
const shelf = (
  zones: OverviewZone[],
  fields: Partial<OverviewShelf> = {},
): OverviewShelf => ({
  id: "s1",
  identifier: "cereal",
  name: "Cereal",
  location: "Aisle 1",
  demo: false,
  reference: { id: "ref" },
  setup_outdated: false,
  last_error: null,
  current: null,
  latest_attempt: null,
  active_alert: null,
  zones,
  ...fields,
});

test("each Low or Empty zone is its own restocking alert, Empty first", () => {
  const items = restockingItems([
    shelf([low("Row 1"), zone("Row 2"), empty("Row 3")]),
  ]);
  assert.deepEqual(
    items.map((i) => [i.title, i.severity]),
    [
      ["Cereal · Row 3", "Empty"],
      ["Cereal · Row 1", "Low"],
    ],
  );
});

test("a shelf with one zone is named without the zone", () => {
  assert.equal(restockingItems([shelf([low("Row 1")])])[0].title, "Cereal");
});

test("alerts of the same severity are listed most recent first", () => {
  const items = restockingItems([
    shelf([low("Row 1", "a", "2026-01-02"), low("Row 2", "b", "2026-01-05")]),
  ]);
  assert.deepEqual(
    items.map((i) => i.alertId),
    ["b", "a"],
  );
});

test("a Low reading whose task was closed by a past restock report is still listed", () => {
  const items = restockingItems([
    shelf([zone("Row 1", { status: "Low", classification: "Low" })]),
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].alertId, null);
  assert.equal(items[0].firstDetected, null);
  assert.equal(items[0].lastDetected, "2026-01-02");
});

test("an open alert stays listed while its zone waits for a photo after setup", () => {
  const waiting = zone("Row 1", {
    status: "Not checked",
    classification: null,
    checked_at: null,
    active_alert: alert("a", "Empty"),
  });
  assert.equal(restockingItems([shelf([waiting])])[0].severity, "Empty");
});

test("photo and setup problems are listed separately from restocking", () => {
  const shelves = [
    shelf([zone("Row 1")], { last_error: "Photo is too blurred." }),
    shelf([zone("Row 1")], { id: "s2", name: "Tea", setup_outdated: true }),
    shelf([zone("Row 1")], { id: "s3", name: "Jam" }),
  ];
  assert.deepEqual(restockingItems(shelves), []);
  assert.deepEqual(problemItems(shelves), [
    {
      shelfId: "s1",
      title: "Cereal",
      label: "Photo needs review",
      detail: "Photo is too blurred.",
      href: "/shelves/s1/check",
      action: "Check stock",
    },
    {
      shelfId: "s2",
      title: "Tea",
      label: "Setup needs updating",
      detail: null,
      href: "/shelves/s2/setup",
      action: "Update setup",
    },
  ]);
});

test("alerts that existed when the dashboard opened are not new", () => {
  const items = restockingItems([shelf([low("Row 1")])]);
  assert.deepEqual(newAlerts(null, items), []);
  assert.deepEqual(newAlerts(alertSnapshot(items), items), []);
});

test("an alert raised since the last update is new", () => {
  const before = restockingItems([shelf([low("Row 1"), zone("Row 2")])]);
  const after = restockingItems([shelf([low("Row 1"), empty("Row 2")])]);
  assert.deepEqual(
    newAlerts(alertSnapshot(before), after).map((i) => i.alertId),
    ["Row 2"],
  );
});

test("Low worsening to Empty is new again; Empty improving to Low is not", () => {
  const wasLow = restockingItems([shelf([low("Row 1", "a")])]);
  const isEmpty = restockingItems([shelf([empty("Row 1", "a")])]);
  assert.equal(newAlerts(alertSnapshot(wasLow), isEmpty).length, 1);
  assert.equal(newAlerts(alertSnapshot(isEmpty), wasLow).length, 0);
});

test("a repeated photo of a still-Low zone is not new", () => {
  const first = restockingItems([shelf([low("Row 1", "a", "2026-01-02")])]);
  const again = restockingItems([shelf([low("Row 1", "a", "2026-01-09")])]);
  assert.deepEqual(newAlerts(alertSnapshot(first), again), []);
});

test("possible misplaced items are a problem, naming the zones", () => {
  const shelves = [
    shelf([zone("Top row", { misplaced: true }), zone("Bottom row")]),
    shelf([zone("Row 1", { misplaced: true })], { id: "s2", name: "Tea" }),
    shelf([zone("Row 1")], { id: "s3", name: "Jam" }),
  ];
  assert.deepEqual(problemItems(shelves), [
    {
      shelfId: "s1",
      title: "Cereal",
      label: "Possible misplaced items",
      detail: "Top row",
      href: "/shelves/s1?arrangement=1",
      action: "Review items",
    },
    {
      shelfId: "s2",
      title: "Tea",
      label: "Possible misplaced items",
      detail: null,
      href: "/shelves/s2?arrangement=1",
      action: "Review items",
    },
  ]);
});

test("a shelf with a photo problem and misplaced items lists both", () => {
  const items = problemItems([
    shelf([zone("Row 1", { misplaced: true })], {
      last_error: "Photo is too blurred.",
    }),
  ]);
  assert.deepEqual(
    items.map((item) => item.label),
    ["Photo needs review", "Possible misplaced items"],
  );
});

test("only problems that appeared since the last update are new", () => {
  const review = {
    shelfId: "a",
    title: "Cereal",
    label: "Photo needs review",
    detail: null,
    href: "/shelves/a/check",
    action: "Check stock",
  };
  const misplaced = { ...review, label: "Possible misplaced items" };
  assert.deepEqual(newProblems(null, [review]), []);
  assert.deepEqual(newProblems(problemKeys([review]), [review, misplaced]), [
    misplaced,
  ]);
});

const task = (shelfId: string, severity = "Low") => ({
  key: `${shelfId}-${severity}`,
  shelfId,
  alertId: `${shelfId}-${severity}`,
  zoneId: `${shelfId}-zone`,
  title: shelfId,
  severity,
  percent: null,
  firstDetected: null,
  lastDetected: null,
  href: `/shelves/${shelfId}/check`,
});
const outdated = (shelfId: string) => ({
  shelfId,
  title: shelfId,
  label: "Setup needs updating",
  detail: null,
  href: `/shelves/${shelfId}/setup`,
  action: "Update setup",
});

test("a shelf that needs restocking and has a problem is listed once", () => {
  const list = priorityList(
    [{ id: "shoes", name: "Shoes" }],
    [task("shoes", "Empty")],
    [outdated("shoes")],
  );
  assert.equal(list.length, 1);
  assert.equal(list[0].restocking.length, 1);
  assert.equal(list[0].problems.length, 1);
});

test("problems come first, then Empty, then Low", () => {
  const shelves = ["low", "empty", "broken"].map((id) => ({ id, name: id }));
  const list = priorityList(
    shelves,
    [task("empty", "Empty"), task("low")],
    [outdated("broken")],
  );
  assert.deepEqual(
    list.map((entry) => entry.shelfId),
    ["broken", "empty", "low"],
  );
});

test("the one button does what has to happen next", () => {
  const shelves = ["a", "b"].map((id) => ({ id, name: id }));
  const list = priorityList(shelves, [task("a"), task("b")], [outdated("a")]);
  assert.deepEqual(
    list.map((entry) => [entry.action, entry.href]),
    [
      ["Update setup", "/shelves/a/setup"],
      ["Check stock", "/shelves/b/check"],
    ],
  );
});

test("shelves with nothing wrong are not listed", () => {
  assert.deepEqual(priorityList([{ id: "a", name: "A" }], [], []), []);
});
