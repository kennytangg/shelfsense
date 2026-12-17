import type { Page } from "@playwright/test";
import { test, expect } from "../support/test";
import { ShelfApi, type ApiShelf } from "../support/api";
import { alertsBadge } from "../support/ui";

/** The acceptance target: an alert is visible within this long of analysis finishing. */
const ALERT_DEADLINE_MS = 5000;

const toast = (page: Page) =>
  page.getByRole("status").filter({ hasText: /new alert/i });
const alertsPanel = (page: Page) =>
  page.getByRole("region", { name: "Alerts" });

/** Marks the document, so a test can prove it was never reloaded. */
const markPage = (page: Page) =>
  page.evaluate(() => Object.assign(window, { sameDocument: true }));
const wasNotReloaded = (page: Page) =>
  page.evaluate(() => "sameDocument" in window);

test.describe("Live alerts", () => {
  let api: ShelfApi;
  let shelf: ApiShelf;

  test.beforeEach(async ({ request }) => {
    api = new ShelfApi(request);
    await api.removeAll();
    shelf = await api.createCalibrated("Cereal", "Aisle 2");
    await api.check(shelf.id, "full");
  });

  test("an alert appears on an open dashboard within 5 seconds of analysis", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(alertsPanel(page)).toContainText("No shelves need attention.");
    await markPage(page);

    // Sent from outside the page, like the folder watcher or another device.
    await api.check(shelf.id, "low");
    const analysed = Date.now();

    await expect(toast(page)).toContainText("Cereal is Low", {
      timeout: ALERT_DEADLINE_MS,
    });
    const elapsed = Date.now() - analysed;
    test.info().annotations.push({
      type: "alert-latency-ms",
      description: String(elapsed),
    });
    console.log(`Alert visible ${elapsed} ms after analysis finished`);
    expect(elapsed).toBeLessThan(ALERT_DEADLINE_MS);

    await expect(alertsPanel(page)).toContainText("Cereal");
    await expect(alertsBadge(page)).toContainText("1");
    await expect(page.getByRole("article", { name: "Cereal" })).toHaveAttribute(
      "data-highlighted",
      "true",
    );
    expect(await wasNotReloaded(page)).toBe(true);

    await page.getByRole("button", { name: "Dismiss new alerts" }).click();
    await expect(toast(page)).toHaveCount(0);
    await expect(alertsPanel(page)).toContainText("Cereal");
  });

  test("Low worsening to Empty is announced again, and Full clears it", async ({
    page,
  }) => {
    await api.check(shelf.id, "low");
    await page.goto("/");
    await expect(alertsPanel(page)).toContainText("Cereal");

    await api.check(shelf.id, "empty");
    await expect(toast(page)).toContainText("Cereal is Empty", {
      timeout: ALERT_DEADLINE_MS,
    });

    await api.check(shelf.id, "full");
    await expect(alertsPanel(page)).toContainText(
      "No shelves need attention.",
      {
        timeout: ALERT_DEADLINE_MS,
      },
    );
    await expect(toast(page)).toHaveCount(0);
  });

  test("alerts that were already open are listed without a pop-up", async ({
    page,
  }) => {
    await api.check(shelf.id, "low");
    await page.goto("/");
    await expect(alertsPanel(page)).toContainText("Cereal");
    // Long enough for at least one more update to arrive.
    await page.waitForResponse((r) => r.url().endsWith("/api/overview"));
    await expect(toast(page)).toHaveCount(0);
  });

  test("a background tab keeps checking for alerts", async ({ page }) => {
    await page.goto("/");
    await expect(alertsPanel(page)).toContainText("No shelves need attention.");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        get: () => "hidden",
      });
      window.dispatchEvent(new Event("visibilitychange"));
    });

    await api.check(shelf.id, "low");

    await expect(toast(page)).toContainText("Cereal is Low", {
      timeout: ALERT_DEADLINE_MS,
    });
  });

  test("a dropped connection keeps the dashboard on screen and recovers", async ({
    page,
  }) => {
    await page.goto("/");
    const card = page.getByRole("article", { name: "Cereal" });
    await expect(card).toBeVisible();

    await page.route("**/api/overview", (route) => route.abort());
    const warning = page.getByText("Can’t reach ShelfSense right now.");
    await expect(warning).toBeVisible({ timeout: 15_000 });
    await expect(card).toBeVisible();

    await page.unroute("**/api/overview");
    await expect(warning).toHaveCount(0, { timeout: 15_000 });
  });
});
