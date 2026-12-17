import { test, expect } from "../support/test";
import { ShelfApi } from "../support/api";

test.describe("Security protections", () => {
  test("pages and the API carry the security headers", async ({ request }) => {
    for (const path of ["/", "/alerts", "/api/shelves"]) {
      const headers = (await request.get(path)).headers();
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["x-frame-options"], path).toBe("DENY");
      expect(headers["referrer-policy"], path).toBe("no-referrer");
      expect(headers["content-security-policy"], path).toContain(
        "frame-ancestors 'none'",
      );
    }
  });

  test("a write that a browser marks as cross-site is refused, and own-site writes work", async ({
    request,
  }) => {
    const api = new ShelfApi(request);
    const before = (await api.list()).length;
    const planted = await request.post("/api/shelves", {
      headers: {
        "Sec-Fetch-Site": "cross-site",
        Origin: "https://evil.example",
        "Content-Type": "text/plain",
      },
      data: JSON.stringify({ name: "Planted", location: "Anywhere" }),
    });
    expect(planted.status()).toBe(403);
    expect(await api.list()).toHaveLength(before);
  });

  test("the add-shelf form still works from the app itself", async ({
    page,
  }) => {
    await page.goto("/shelves/new");
    await page.getByLabel("Shelf name").fill("Own site shelf");
    await page.getByLabel("Location", { exact: true }).fill("Aisle 9");
    await page.getByRole("button", { name: "Add shelf", exact: true }).click();
    await expect(page).toHaveURL(/\/shelves\/[^/]+\/setup$/);
  });
});
