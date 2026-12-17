import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "../support/test";
import { ShelfApi, type ApiShelf } from "../support/api";
import { SHELF_IMAGES } from "../support/fixtures";
import {
  addShelfViaForm,
  openAlerts,
  resultBadge,
  selectFixtureArea,
  shelfIdFromUrl,
  statusText,
} from "../support/ui";

/**
 * Replaces the browser's camera with a stream of whatever picture `aimCamera`
 * last chose, so a test can photograph an empty shelf, then a full one.
 */
async function installCamera(page: Page) {
  await page.addInitScript(() => {
    const state = { live: [] as MediaStreamTrack[] };
    Object.assign(window, { testCamera: state });
    navigator.mediaDevices.getUserMedia = async () => {
      const image = new Image();
      image.src = sessionStorage.getItem("test-camera")!;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d")!;
      const draw = () => context.drawImage(image, 0, 0);
      draw();
      // A canvas stream only produces frames while the canvas is being drawn to.
      setInterval(draw, 50);
      const stream = canvas.captureStream(20);
      state.live.push(...stream.getTracks());
      return stream;
    };
  });
}
const aimCamera = (page: Page, path: string) =>
  page.evaluate(
    (url) => sessionStorage.setItem("test-camera", url),
    `data:image/png;base64,${readFileSync(path).toString("base64")}`,
  );
const camerasLeftOn = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as { testCamera: { live: MediaStreamTrack[] } }
      ).testCamera.live.filter((track) => track.readyState === "live").length,
  );

async function takePhoto(page: Page, button: string, picture: string) {
  await aimCamera(page, picture);
  await page.getByRole("button", { name: button }).click();
  const capture = page.getByRole("button", { name: "Capture", exact: true });
  await expect(capture).toBeEnabled();
  await capture.click();
  await expect(capture).toHaveCount(0);
}

test.describe("Camera capture", () => {
  let api: ShelfApi;
  test.beforeEach(async ({ page, request }) => {
    api = new ShelfApi(request);
    await api.removeAll();
    await installCamera(page);
  });

  test("a shelf can be set up and checked entirely with the camera", async ({
    page,
  }) => {
    await addShelfViaForm(page, "Webcam shelf", "Counter");
    const id = shelfIdFromUrl(page);
    await takePhoto(page, "Use camera for empty reference", SHELF_IMAGES.empty);
    await takePhoto(
      page,
      "Use camera for stocked reference",
      SHELF_IMAGES.full,
    );
    await selectFixtureArea(page);
    await page.getByRole("button", { name: "Save setup", exact: true }).click();
    await expect(page).toHaveURL(`/shelves/${id}/check`);

    await takePhoto(page, "Use camera for current shot", SHELF_IMAGES.low);
    await page
      .getByRole("button", { name: "Check stock", exact: true })
      .click();
    await expect(page).toHaveURL(`/shelves/${id}`);
    await expect(resultBadge(page)).toHaveText(statusText("Low"));
    await expect.poll(() => openAlerts(page)).toBe(1);
  });

  test.describe("on the check page", () => {
    let shelf: ApiShelf;
    test.beforeEach(async ({ page }) => {
      shelf = await api.createCalibrated("Webcam shelf", "Counter");
      await page.goto(`/shelves/${shelf.id}/check`);
      await aimCamera(page, SHELF_IMAGES.full);
    });
    const open = (page: Page) =>
      page.getByRole("button", { name: "Use camera for current shot" }).click();

    test("nothing is taken or sent until Capture and Check stock are pressed", async ({
      page,
    }) => {
      await open(page);
      await expect(page.getByLabel("Camera preview")).toBeVisible();
      const check = page.getByRole("button", {
        name: "Check stock",
        exact: true,
      });
      await expect(check).toBeDisabled();
      await page.getByRole("button", { name: "Capture", exact: true }).click();
      await expect(check).toBeEnabled();
      expect((await api.get(shelf.id)).status).toBe("Not checked");
    });

    test("the camera is switched off after a capture", async ({ page }) => {
      await open(page);
      await page.getByRole("button", { name: "Capture", exact: true }).click();
      await expect.poll(() => camerasLeftOn(page)).toBe(0);
    });

    test("the camera is switched off on Cancel", async ({ page }) => {
      await open(page);
      await expect(
        page.getByRole("button", { name: "Capture", exact: true }),
      ).toBeEnabled();
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect.poll(() => camerasLeftOn(page)).toBe(0);
      await expect(page.getByLabel("Camera preview")).toHaveCount(0);
    });

    test("a blocked camera is explained and uploading still works", async ({
      page,
    }) => {
      await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = () =>
          Promise.reject(new DOMException("denied", "NotAllowedError"));
      });
      await open(page);
      await expect(page.locator("main").getByRole("alert")).toContainText(
        "Camera access is blocked",
      );
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByLabel("Shelf photo").setInputFiles(SHELF_IMAGES.full);
      await expect(
        page.getByRole("button", { name: "Check stock", exact: true }),
      ).toBeEnabled();
    });
  });
});
