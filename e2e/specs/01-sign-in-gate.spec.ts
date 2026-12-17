import { test, expect } from "@playwright/test";
import { ENV, requiredEnv } from "../support/state";

// Global setup starts a second server in hosted mode (VERCEL set). The gate on a
// local server is covered in 15-privacy.spec.ts.
const gateUrl = () => requiredEnv(ENV.gateUrl);
const username = () => requiredEnv(ENV.operatorUser);
const password = () => requiredEnv(ENV.operatorPassword);

test.describe("Sign-in gate", () => {
  test("sends visitors who are not signed in to the login page", async ({
    browser,
  }) => {
    const context = await browser.newContext({ baseURL: gateUrl() });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Shelves" })).toHaveCount(0);
    await context.close();
  });

  test("keeps the API and photo storage closed too", async ({ playwright }) => {
    const anonymous = await playwright.request.newContext({
      baseURL: gateUrl(),
    });
    for (const path of ["/api/health", "/api/shelves", "/media/x.png"]) {
      expect((await anonymous.get(path)).status(), path).toBe(401);
    }
    await anonymous.dispose();
  });

  test("refuses a wrong password, accepts the right one and signs out", async ({
    browser,
  }) => {
    const context = await browser.newContext({ baseURL: gateUrl() });
    const page = await context.newPage();
    await page.goto("/login");
    const signIn = async (value: string) => {
      await page.getByLabel("Username").fill(username());
      await page.getByLabel("Password").fill(value);
      await page.getByRole("button", { name: "Sign in" }).click();
    };
    // The gate server is plain http, where a Secure cookie would not be kept.
    await signIn("not-the-password");
    await expect(page.getByText("is not right")).toBeVisible();
    await signIn(password());
    await expect(page.getByRole("heading", { name: "Shelves" })).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await context.close();
  });

  test("lets scripts in with Basic credentials", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: gateUrl(),
      // Sent up front: there is no browser challenge to answer any more.
      extraHTTPHeaders: {
        Authorization: `Basic ${Buffer.from(`${username()}:${password()}`).toString("base64")}`,
      },
    });
    const page = await context.newPage();
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Shelves" })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Main navigation" }),
    ).toBeVisible();
    expect((await context.request.get("/api/health")).ok()).toBe(true);
    await context.close();
  });
});
