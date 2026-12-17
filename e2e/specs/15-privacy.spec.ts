import { test, expect } from "../support/test";
import { ShelfApi, type ApiShelf } from "../support/api";
import { SHELF_IMAGES } from "../support/fixtures";
import { addShelfViaForm, selectFixtureArea } from "../support/ui";
import { ENV, requiredEnv } from "../support/state";

test.describe("Staff sign-in on a local server", () => {
  test("pages, data and photos are closed without the password", async ({
    playwright,
  }) => {
    const anonymous = await playwright.request.newContext({
      baseURL: requiredEnv(ENV.baseUrl),
      extraHTTPHeaders: {},
    });
    for (const path of ["/", "/api/overview", "/media/anything.png"]) {
      const response = await anonymous.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(path === "/" ? 307 : 401);
    }
    await anonymous.dispose();
  });

  test("a wrong password is refused", async ({ playwright }) => {
    const wrong = await playwright.request.newContext({
      baseURL: requiredEnv(ENV.baseUrl),
      extraHTTPHeaders: {
        Authorization:
          "Basic " + Buffer.from("staff:not-the-password").toString("base64"),
      },
    });
    expect((await wrong.get("/api/overview")).status()).toBe(401);
    await wrong.dispose();
  });
});

test.describe("Shelf-only photos", () => {
  let api: ShelfApi;
  test.beforeEach(async ({ request }) => {
    api = new ShelfApi(request);
    await api.removeAll();
  });

  test("setup asks for no people in frame, and warns while nothing would be cropped", async ({
    page,
  }) => {
    await addShelfViaForm(page, "Privacy shelf", "Aisle 4");
    await expect(page.getByText("no people in view")).toBeVisible();
    await page.getByLabel("Shelf photo").setInputFiles(SHELF_IMAGES.empty);
    await page
      .getByLabel("Fully stocked photo")
      .setInputFiles(SHELF_IMAGES.full);
    await page.getByRole("button", { name: "Use entire image" }).click();
    const warning = page.getByText("check photos will be kept uncropped");
    await expect(warning).toBeVisible();
    await selectFixtureArea(page);
    await expect(warning).toHaveCount(0);
  });

  test("a stored check photo is smaller than the photo that was uploaded", async ({
    request,
  }) => {
    const shelf: ApiShelf = await api.create("Privacy shelf", "Aisle 4");
    const calibrated = await request.post(
      `/api/shelves/${shelf.id}/calibration`,
      {
        multipart: {
          file: {
            name: "empty.png",
            mimeType: "image/png",
            buffer: (await import("node:fs")).readFileSync(SHELF_IMAGES.empty),
          },
          config: JSON.stringify({
            roi: { x: 0.05, y: 0.1, width: 0.9, height: 0.39 },
          }),
        },
      },
    );
    expect(calibrated.ok()).toBe(true);
    const { reference } = await calibrated.json();
    const check = await api.check(shelf.id, "full");
    expect(check.input.height).toBeLessThan(reference.height / 2);
  });
});
