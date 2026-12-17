import type { Page } from "@playwright/test";
import { test, expect } from "../support/test";
import { ShelfApi, type ApiShelf } from "../support/api";
import { SHELF_IMAGES } from "../support/fixtures";
import { checkHistory, checkStock, openSection } from "../support/ui";

const comparison = (page: Page) =>
  page.getByRole("region", { name: "Photo comparison" });

test.describe("Photo comparison", () => {
  let shelf: ApiShelf;

  test.beforeEach(async ({ request }) => {
    const api = new ShelfApi(request);
    await api.removeAll();
    shelf = await api.create("Cereal", "Aisle 2");
    await api.calibrate(shelf.id, "empty", { stocked: "full" });
  });

  test("nothing is shown before the first check, and the first check says there is nothing earlier", async ({
    page,
  }) => {
    await page.goto(`/shelves/${shelf.id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cereal");
    await expect(comparison(page)).toHaveCount(0);

    await checkStock(page, shelf.id, SHELF_IMAGES.full);
    await openSection(page, "Compare with previous photo");
    await expect(comparison(page)).toContainText(
      "No earlier photo with this setup to compare yet.",
    );
  });

  test("a new check shows before and after with the missing stock highlighted", async ({
    page,
  }) => {
    await checkStock(page, shelf.id, SHELF_IMAGES.full);
    await checkStock(page, shelf.id, SHELF_IMAGES.low);

    await openSection(page, "Compare with previous photo");
    const card = comparison(page);
    const badges = card.locator("[data-slot=badge]");
    await expect(badges).toHaveText(["Full", "Low"]);
    await expect(card).toContainText(/\d+% → \d+% of full \(down \d+ points\)/);
    await expect(
      card.getByRole("img", { name: "Shelf photo before the change" }),
    ).toBeVisible();
    const overlay = card.getByRole("img", { name: "Stock changes in Row 1" });
    await expect
      .poll(() => overlay.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);

    await card.getByLabel("Highlight changes").uncheck();
    await expect(overlay).toHaveCount(0);
    await card.getByLabel("Highlight changes").check();
    await expect(overlay).toBeVisible();
  });

  test("an earlier check can be compared from the history", async ({
    page,
  }) => {
    await checkStock(page, shelf.id, SHELF_IMAGES.full);
    await checkStock(page, shelf.id, SHELF_IMAGES.low);
    await checkStock(page, shelf.id, SHELF_IMAGES.full);
    await openSection(page, "Compare with previous photo");
    const badges = comparison(page).locator("[data-slot=badge]");
    await expect(badges).toHaveText(["Low", "Full"]);

    // Newest first, so the middle row is the Low photo.
    await openSection(page, "History");
    await checkHistory(page)
      .getByRole("listitem")
      .nth(1)
      .getByRole("link", { name: /^Compare photo from/ })
      .click();
    await expect(page).toHaveURL(/\?photo=.+#comparison$/);
    await expect(badges).toHaveText(["Full", "Low"]);
    await expect(comparison(page)).toBeInViewport();
  });
});
