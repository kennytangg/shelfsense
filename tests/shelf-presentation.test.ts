import { test } from "node:test";
import assert from "node:assert/strict";
import type { Shelf } from "../src/components/api-client";
import { shelfPresentation } from "../src/components/shelf-presentation";
const shelf = (fields: Partial<Shelf> = {}): Shelf =>
  ({
    id: "test",
    reference: { id: "ref" },
    current: { id: "valid", classification: "Empty" },
    active_alert: null,
    last_error: null,
    latest_attempt: null,
    ...fields,
  }) as Shelf;
test("setup determines route even when historical tasks and errors remain", () => {
  assert.deepEqual(
    shelfPresentation(
      shelf({
        reference: null,
        active_alert: { id: "alert" } as Shelf["active_alert"],
        last_error: "invalid photo",
      }),
    ),
    {
      badge: "Needs setup",
      action: "Set up shelf",
      href: "/shelves/test/setup",
      exception: "Photo needs review",
    },
  );
});
test("stock classifications retain their meaning independently of pending tasks", () => {
  for (const classification of ["Full", "Low", "Empty"]) {
    const current = { id: "valid", classification } as Shelf["current"];
    const active = shelfPresentation(
      shelf({
        current,
        active_alert: { id: "alert" } as Shelf["active_alert"],
      }),
    );
    assert.equal(shelfPresentation(shelf({ current })).badge, classification);
    assert.equal(active.badge, classification);
    assert.equal(active.action, "Check stock");
    assert.equal(active.href, "/shelves/test/check");
    assert.equal(active.exception, null);
  }
});
test("failed latest photo retains measurement and stock check action with one exception", () => {
  const presentation = shelfPresentation(
    shelf({
      active_alert: { id: "alert" } as Shelf["active_alert"],
      latest_attempt: {
        id: "review",
        outcome: "Needs review",
      } as Shelf["latest_attempt"],
    }),
  );
  assert.deepEqual(presentation, {
    badge: "Empty",
    action: "Check stock",
    href: "/shelves/test/check",
    exception: "Photo needs review",
  });
});
test("missing current result is never replaced by stale shelf status", () => {
  const presentation = shelfPresentation(
    shelf({
      current: null,
      status: "Full",
      last_error: "review",
    }),
  );
  assert.equal(presentation.badge, "Not checked yet");
  assert.equal(presentation.action, "Check stock");
  assert.equal(presentation.exception, "Photo needs review");
});
test("an outdated setup sends staff to setup, not to a check that cannot succeed", () => {
  const presentation = shelfPresentation(
    shelf({
      setup_outdated: true,
      active_alert: { id: "alert" } as Shelf["active_alert"],
      last_error: "Detection was improved.",
    }),
  );
  assert.deepEqual(presentation, {
    badge: "Empty",
    action: "Update setup",
    href: "/shelves/test/setup",
    exception: "Setup needs updating",
  });
});
test("every state has one action label and destination", () => {
  const cases: [Partial<Shelf>, string, string][] = [
    [{ reference: null }, "Set up shelf", "/shelves/test/setup"],
    [{}, "Check stock", "/shelves/test/check"],
    [
      { active_alert: { id: "alert" } as Shelf["active_alert"] },
      "Check stock",
      "/shelves/test/check",
    ],
  ];
  for (const [fields, action, href] of cases) {
    const presentation = shelfPresentation(shelf(fields));
    assert.equal(presentation.action, action);
    assert.equal(presentation.href, href);
  }
});
