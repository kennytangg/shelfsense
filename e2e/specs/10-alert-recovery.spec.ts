import { Pool } from "pg";
import { test, expect } from "../support/test";
import { SHELF_IMAGES } from "../support/fixtures";
import { ShelfApi } from "../support/api";
import { ENV, requiredEnv } from "../support/state";
import {
  alertsBadge,
  alertsPanel,
  checkStock,
  resultBadge,
} from "../support/ui";

test("a rejected photo puts a Full shelf in Alerts until a valid photo", async ({
  page,
  request,
}) => {
  const api = new ShelfApi(request);
  await api.removeAll();
  const shelf = await api.createCalibrated("Blurry shelf", "Aisle 5");
  await api.check(shelf.id, "full");
  await page.goto("/");
  await expect(alertsPanel(page)).toContainText("No shelves need attention.");

  await api.check(shelf.id, "mismatchedFraming");
  // A stock filter narrows the shelf cards, never the alerts panel.
  await page.goto("/?status=Low");
  const problems = page.getByRole("list", { name: "Photo and setup problems" });
  await expect(problems).toContainText("Blurry shelf");
  await expect(problems).toContainText("Photo needs review");
  await expect(alertsBadge(page)).toHaveText(/^1/);
  await page.goto(`/shelves/${shelf.id}`);
  await expect(resultBadge(page)).toHaveText("Full");
  await expect(page.getByText("This shelf needs restocking.")).toHaveCount(0);

  await checkStock(page, shelf.id, SHELF_IMAGES.full);
  await expect(alertsBadge(page)).toHaveCount(0);
});

/** Recreates records left by earlier releases, which the current API cannot produce. */
test.describe("Alerts left by earlier releases", () => {
  let database: Pool;
  test.beforeAll(() => {
    database = new Pool({ connectionString: requiredEnv(ENV.databaseUrl) });
  });
  test.afterAll(() => database.end());
  test.beforeEach(({ request }) => new ShelfApi(request).removeAll());

  test("a shelf reported restocked but never rechecked stays in Alerts until a Full photo", async ({
    page,
    request,
  }) => {
    const api = new ShelfApi(request);
    const shelf = await api.createCalibrated("Reported shelf", "Aisle 5");
    await api.check(shelf.id, "low");
    await database.query(
      "UPDATE alerts SET state='Resolved', resolution_reason='Staff reported restocked', resolved_at=now() WHERE shelf_id=$1",
      [shelf.id],
    );
    await database.query(
      "UPDATE zones SET reported_restocked_at=now() WHERE shelf_id=$1",
      [shelf.id],
    );

    await page.goto("/");
    await expect(
      page.getByRole("list", { name: "Restocking alerts" }),
    ).toContainText("Reported shelf");
    await expect(alertsBadge(page)).toContainText("1");

    await checkStock(page, shelf.id, SHELF_IMAGES.full);
    await expect(resultBadge(page)).toHaveText("Full");
    await expect(alertsBadge(page)).toHaveCount(0);
  });

  test("an outdated setup is explained, and redoing it lets the alert clear", async ({
    page,
    request,
  }) => {
    const api = new ShelfApi(request);
    const shelf = await api.createCalibrated("Outdated shelf", "Aisle 5");
    await api.check(shelf.id, "low");
    await database.query(
      `UPDATE zones SET settings = settings || '{"stocked_coverage":0.8,"stocked_algorithm":"empty-reference-lab/1.1"}'::jsonb WHERE shelf_id=$1`,
      [shelf.id],
    );

    await page.goto("/");
    const card = page.getByRole("article", { name: "Outdated shelf" });
    await expect(card.getByText("Setup needs updating")).toBeVisible();

    // The check page refuses a photo that could only fail.
    await page.goto(`/shelves/${shelf.id}/check`);
    await expect(page.getByLabel("Shelf photo")).toHaveCount(0);
    await page.getByRole("link", { name: "Update setup" }).click();

    // The saved empty photo is reused; only a stocked photo is needed.
    await page
      .locator("input[type=file]")
      .last()
      .setInputFiles(SHELF_IMAGES.full);
    await page.getByRole("button", { name: "Save setup" }).click();
    await expect(page).toHaveURL(`/shelves/${shelf.id}/check`);

    await checkStock(page, shelf.id, SHELF_IMAGES.full);
    await expect(resultBadge(page)).toHaveText("Full");
    await expect(alertsBadge(page)).toHaveCount(0);
    const [task] = await api.alertsFor(shelf.id);
    expect(task.resolution_reason).toBe("Verified full");
  });
});
