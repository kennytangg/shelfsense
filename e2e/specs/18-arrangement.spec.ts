import type { Page } from "@playwright/test";
import { test, expect } from "../support/test";
import { ShelfApi, type ApiShelf } from "../support/api";
import { SHELF_IMAGES } from "../support/fixtures";

const arrangement = (page: Page) =>
  page.getByRole("region", { name: "Product arrangement" });
const problems = (page: Page) =>
  page.getByRole("list", { name: "Alerts by shelf" });

test.describe("Misplaced items", () => {
  let api: ShelfApi;
  let shelf: ApiShelf;

  test.beforeEach(async ({ request }) => {
    api = new ShelfApi(request);
    await api.removeAll();
    shelf = await api.create("Cereal", "Aisle 2");
    await api.calibrate(shelf.id, "empty", { stocked: "full" });
  });

  test("staff save an arrangement photo, and a mixed-up shelf is flagged until it is put right", async ({
    page,
  }) => {
    await page.goto(`/shelves/${shelf.id}`);
    await expect(arrangement(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Shelf actions" }).click();
    await page.getByRole("menuitem", { name: "Misplaced items" }).click();
    const section = arrangement(page);
    await expect(section).toContainText("correctly arranged");
    await section
      .getByLabel("Arrangement photo", { exact: true })
      .setInputFiles(SHELF_IMAGES.full);
    await section
      .getByRole("button", { name: "Save arrangement photo" })
      .click();
    await expect(section).toContainText("Not checked since");

    await api.check(shelf.id, "misplaced");
    await page.goto(`/shelves/${shelf.id}?arrangement=1`);
    await expect(section).toContainText("Possible misplaced items");
    await page.goto("/alerts?show=review");
    await expect(problems(page)).toContainText("Cereal");
    await expect(problems(page)).toContainText("Possible misplaced items");

    await api.check(shelf.id, "full");
    await expect(problems(page)).toHaveCount(0, { timeout: 5000 });
    await page.goto(`/shelves/${shelf.id}?arrangement=1`);
    await expect(section).toContainText("Matches the arrangement photo");

    await section
      .getByRole("button", { name: "Stop checking arrangement" })
      .click();
    await expect(
      section.getByLabel("Arrangement photo", { exact: true }),
    ).toBeVisible();
  });

  test("a photo that is not fully stocked is refused as the arrangement", async ({
    page,
  }) => {
    await page.goto(`/shelves/${shelf.id}?arrangement=1`);
    const section = arrangement(page);
    await section
      .getByLabel("Arrangement photo", { exact: true })
      .setInputFiles(SHELF_IMAGES.low);
    await section
      .getByRole("button", { name: "Save arrangement photo" })
      .click();
    await expect(section.getByRole("alert")).toContainText("Full shelf photo");
  });
});
