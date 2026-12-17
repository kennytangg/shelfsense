import { test, expect } from "../support/test";
import { ShelfApi } from "../support/api";

// Chromium's built-in fake webcam: unlike 16-camera.spec.ts nothing is stubbed,
// so this also proves the Permissions-Policy header lets the page open a camera.
test.use({
  launchOptions: {
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});

test("the browser's own camera API delivers a photo", async ({
  page,
  request,
}) => {
  const api = new ShelfApi(request);
  await api.removeAll();
  const shelf = await api.createCalibrated("Webcam shelf", "Counter");
  await page.goto(`/shelves/${shelf.id}/check`);
  await page
    .getByRole("button", { name: "Use camera for current shot" })
    .click();
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await expect(
    page.getByRole("img", { name: "Selected shelf photo preview" }),
  ).toHaveAttribute("src", /^blob:/);
  await expect(page.getByText(/^camera-.+\.jpg$/)).toBeVisible();
});
