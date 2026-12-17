import { test, expect } from "../support/test";
import { ShelfApi } from "../support/api";
import { SHELF_IMAGES } from "../support/fixtures";
import {
  addShelfViaForm,
  openAlerts,
  checkStock,
  selectFixtureArea,
  shelfIdFromUrl,
  statusText,
} from "../support/ui";

test.describe("Shelf zones", () => {
  test.beforeEach(({ request }) => new ShelfApi(request).removeAll());

  test("a shelf split into rows gets a result and an alert per row", async ({
    page,
    request,
  }) => {
    await addShelfViaForm(page, "Two row shelf", "Aisle 3");
    const id = shelfIdFromUrl(page);
    await page.getByLabel("Shelf photo").setInputFiles(SHELF_IMAGES.empty);
    await page
      .getByLabel("Fully stocked photo")
      .setInputFiles(SHELF_IMAGES.full);
    await selectFixtureArea(page);
    await page.getByLabel("Number of rows").fill("2");
    await page.getByRole("button", { name: "Split into rows" }).click();
    await expect(page.getByLabel("Name of zone 1")).toHaveValue("Row 1");
    await expect(page.getByLabel("Name of zone 2")).toHaveValue("Row 2");
    await page.getByLabel("Name of zone 2").fill("Bottom row");
    await page.getByRole("button", { name: "Save setup", exact: true }).click();
    await expect(page).toHaveURL(`/shelves/${id}/check`);

    // This photo has stock on the top row only.
    await checkStock(page, id, SHELF_IMAGES.low);
    const zones = page.getByRole("list", { name: "Zones" });
    const row = (name: string) =>
      zones.getByRole("listitem").filter({ hasText: name });
    await expect(row("Row 1").locator("[data-slot=badge]")).toHaveText(
      statusText("Full"),
    );
    await expect(row("Bottom row").locator("[data-slot=badge]")).toHaveText(
      statusText("Empty"),
    );
    await expect.poll(() => openAlerts(page)).toBe(1);

    const alerts = await new ShelfApi(request).alertsFor(id);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe("Empty");

    await page.goto("/");
    const card = page.getByRole("article", { name: "Two row shelf" });
    const cardRow = (name: string) =>
      card.getByRole("listitem").filter({ hasText: name });
    await expect(cardRow("Row 1")).toContainText("Full");
    await expect(cardRow("Row 1")).toContainText(/Full\s*·\s*\d+%/);
    await expect(cardRow("Bottom row")).toContainText("Empty");
    await expect(cardRow("Bottom row")).toContainText("0%");
    await page.goto("/alerts");
    await expect(
      page.getByRole("list", { name: "Alerts by shelf" }),
    ).toContainText("Two row shelf · Bottom row");

    await checkStock(page, id, SHELF_IMAGES.full);
    await expect(row("Bottom row").locator("[data-slot=badge]")).toHaveText(
      statusText("Full"),
    );
    await expect.poll(() => openAlerts(page)).toBe(0);
  });

  test("overlapping zones are explained and not saved", async ({ page }) => {
    await addShelfViaForm(page, "Overlap shelf", "Aisle 3");
    await page.getByLabel("Shelf photo").setInputFiles(SHELF_IMAGES.empty);
    await page
      .getByLabel("Fully stocked photo")
      .setInputFiles(SHELF_IMAGES.full);
    await selectFixtureArea(page);
    await page.getByRole("button", { name: "Split into rows" }).click();
    // Grow Row 1 down into Row 2.
    await page.getByRole("radio", { name: "Edit Row 1 on the photo" }).check();
    await page.getByRole("button", { name: "Remove Row 3" }).click();
    await page.getByRole("group", { name: /Shelf area selection/ }).focus();
    for (let n = 0; n < 5; n++) await page.keyboard.press("Shift+ArrowDown");
    await page.getByRole("button", { name: "Save setup", exact: true }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText(
      "Row 1 and Row 2 overlap",
    );
    await expect(page).toHaveURL(/\/setup$/);
  });
});
