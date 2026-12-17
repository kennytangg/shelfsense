import AxeBuilder from "@axe-core/playwright";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { openSync, closeSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { setTimeout } from "node:timers/promises";
import { Pool } from "pg";
import { config } from "dotenv";
import { chromium, expect, type Page } from "@playwright/test";
config({ path: ".env", quiet: true });
async function main() {
  if (!process.env.TEST_DATABASE_URL)
    throw Error("TEST_DATABASE_URL is required; browser verification skipped");
  const target = new URL(process.env.TEST_DATABASE_URL),
    application = new URL(process.env.DATABASE_URL!);
  if (
    target.pathname === application.pathname ||
    target.protocol !== "postgresql:"
  )
    throw Error("A separate PostgreSQL test database is required");
  const schema = "browser_" + randomUUID().replaceAll("-", ""),
    admin = new Pool({ connectionString: target.toString() }),
    dir = await mkdtemp(tmpdir() + "/shelfsense-browser-");
  await admin.query(`CREATE SCHEMA ${schema}`);
  target.searchParams.set("options", `-csearch_path=${schema}`);
  const env = {
      ...process.env,
      DATABASE_URL: target.toString(),
      MEDIA_DIR: dir + "/media",
      OPERATOR_USERNAME: "staff",
      OPERATOR_PASSWORD: randomUUID(),
    },
    log = openSync("/tmp/shelfsense-browser.log", "w");
  let server: ReturnType<typeof spawn> | undefined,
    browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    for (const script of ["migrate", "initialize"]) {
      const r = spawnSync("npm", ["run", script], {
        env,
        stdio: ["ignore", log, log],
      });
      if (r.status !== 0)
        throw Error(`${script} failed; see /tmp/shelfsense-browser.log`);
    }
    const port = await new Promise<number>((done, reject) => {
      const probe = createServer();
      probe.on("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const address = probe.address();
        const p = typeof address === "object" && address ? address.port : 0;
        probe.close(() => done(p));
      });
    });
    const base = `http://127.0.0.1:${port}`;
    const signIn = {
      Authorization:
        "Basic " +
        Buffer.from(`staff:${env.OPERATOR_PASSWORD}`).toString("base64"),
    };
    // Every request this script makes to the app is made as signed-in staff.
    const plainFetch = globalThis.fetch;
    globalThis.fetch = (input, init) =>
      String(input instanceof Request ? input.url : input).startsWith(base)
        ? plainFetch(input, {
            ...init,
            headers: { ...init?.headers, ...signIn },
          })
        : plainFetch(input, init);
    server = spawn(
      "node",
      [
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      { env, stdio: ["ignore", log, log] },
    );
    for (let n = 0; n < 150; n++) {
      try {
        if ((await fetch(base + "/api/health")).ok) break;
      } catch {}
      if (server.exitCode !== null)
        throw Error("Server exited; see browser log");
      await setTimeout(200);
      if (n === 149) throw Error("Server readiness timed out");
    }
    const executablePath =
      process.env.CHROMIUM_EXECUTABLE ||
      (existsSync("/tmp/shelfsense-browsers/chromium-1194/chrome-linux/chrome")
        ? "/tmp/shelfsense-browsers/chromium-1194/chrome-linux/chrome"
        : undefined);
    browser = await chromium.launch({ headless: true, executablePath });
    const context = await browser.newContext({
        viewport: { width: 1440, height: 1100 },
        extraHTTPHeaders: signIn,
      }),
      page = await context.newPage(),
      errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let releaseShelves!: () => void;
    const shelvesGate = new Promise<void>((resolve) => {
      releaseShelves = resolve;
    });
    await page.route("**/api/overview", async (route) => {
      await shelvesGate;
      await route.continue();
    });
    await page.goto(base);
    const loadingShelves = page.getByRole("status", {
      name: "Loading shelves",
      exact: true,
    });
    await expect(loadingShelves).toBeVisible();
    await expect(loadingShelves.locator("[data-slot=card]")).toHaveCount(6);
    await expect(
      page.getByText("Add your first shelf", { exact: false }),
    ).toHaveCount(0);
    releaseShelves();
    await expect(loadingShelves).toHaveCount(0);
    await page.unroute("**/api/overview");
    await expect(
      page.getByText("Add your first shelf", { exact: false }),
    ).toBeVisible();
    await expect(page.locator("[role=article]")).toHaveCount(0);
    await page
      .getByRole("link", { name: "Add shelf", exact: true })
      .first()
      .click();
    // Workflow pages rely on the header navigation; there are no breadcrumbs.
    const mainNav = page.getByRole("navigation", {
      name: "Main navigation",
      exact: true,
    });
    await expect(
      page.getByRole("navigation", { name: "Breadcrumb", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Add shelf",
    );
    await expect(page.getByLabel("Location", { exact: true })).toHaveAttribute(
      "placeholder",
      /Aisle 2/,
    );
    await expect(
      page
        .getByRole("navigation", { name: "Shelf progress" })
        .locator('[aria-current="step"]'),
    ).toContainText("Add shelf");
    await page.getByLabel("Shelf name").fill("Test cereal shelf");
    await page.getByLabel("Location", { exact: true }).fill("Aisle 1");
    await page.getByRole("button", { name: "Add shelf", exact: true }).click();
    await expect(page).toHaveURL(/\/setup$/);
    const id = new URL(page.url()).pathname.split("/")[2];
    const loadingContext = await browser.newContext({
      extraHTTPHeaders: signIn,
    });
    const loadingPage = await loadingContext.newPage();
    for (const path of [
      `/shelves/${id}`,
      `/shelves/${id}/setup`,
      `/shelves/${id}/check`,
    ]) {
      let releaseShelf!: () => void;
      const shelfGate = new Promise<void>((resolve) => {
        releaseShelf = resolve;
      });
      await loadingPage.route(`**/api/shelves/${id}`, async (route) => {
        await shelfGate;
        await route.continue();
      });
      await loadingPage.goto(base + path);
      const loadingShelf = loadingPage.getByRole("status", {
        name: "Loading shelf",
        exact: true,
      });
      await expect(loadingShelf).toBeVisible();
      await expect(
        loadingShelf.locator("[data-slot=skeleton]").first(),
      ).toBeVisible();
      releaseShelf();
      await expect(loadingShelf).toHaveCount(0);
      await loadingPage.unroute(`**/api/shelves/${id}`);
    }
    await loadingContext.close();
    const progress = page.getByRole("navigation", { name: "Shelf progress" });
    await expect(progress.locator('[aria-current="step"]')).toContainText(
      "Set up",
    );
    await expect(
      progress.getByText("Check stock", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Breadcrumb", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Set up shelf",
    );
    await page.goto(`${base}/shelves/${id}`);
    await expect(
      page.getByRole("navigation", { name: "Breadcrumb", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Test cereal shelf",
    );
    await page.goto(`${base}/shelves/${id}/setup`);
    await expect(
      page.getByRole("button", { name: "Save setup", exact: true }),
    ).toBeDisabled();
    const cancel = mainNav.getByRole("link", {
      name: "Shelves",
      exact: true,
    });
    expect((await cancel.boundingBox())!.y).toBeLessThan(300);
    await cancel.click();
    await expect(page).toHaveURL(base + "/");
    const unconfiguredCard = page.getByRole("article");
    await expect(unconfiguredCard.getByRole("link")).toHaveText([
      "Test cereal shelf",
      "Set up shelf",
    ]);
    await expect(
      unconfiguredCard.getByRole("link", { name: "Set up shelf", exact: true }),
    ).toHaveAttribute("href", `/shelves/${id}/setup`);
    await unconfiguredCard
      .getByRole("link", { name: "Test cereal shelf", exact: true })
      .click();
    await expect(page).toHaveURL(`${base}/shelves/${id}`);
    await page.getByRole("link", { name: "Set up shelf", exact: true }).click();
    await expect(page).toHaveURL(`${base}/shelves/${id}/setup`);
    const sharp = (await import("sharp")).default;
    // The box can only be drawn once both photos are in.
    await page
      .getByLabel("Fully stocked photo")
      .setInputFiles("tests/fixtures/shelves/sh-01-full.png");
    for (const [width, height] of [
      [160, 320],
      [320, 160],
    ]) {
      await page.getByLabel("Shelf photo").setInputFiles({
        name: "geometry.png",
        mimeType: "image/png",
        buffer: await sharp({
          create: { width, height, channels: 3, background: "#bbb" },
        })
          .png()
          .toBuffer(),
      });
      const selection = page.getByRole("group", {
        name: /Shelf area selection/,
      });
      const image = selection.getByRole("img");
      await expect(image).toBeVisible();
      await expect
        .poll(async () => {
          const box = (await image.boundingBox())!;
          return Math.abs(box.width / box.height - width / height);
        })
        .toBeLessThan(0.01);
      // Opening the editor scrolls the page; the drag below uses viewport coordinates.
      await selection.evaluate((e) => e.scrollIntoView({ block: "center" }));
      const imageBox = (await image.boundingBox())!,
        canvas = (await selection.boundingBox())!;
      expect(Math.abs(imageBox.x - canvas.x)).toBeLessThan(1);
      expect(Math.abs(imageBox.y - canvas.y)).toBeLessThan(1);
      expect(Math.abs(imageBox.width - canvas.width)).toBeLessThan(1);
      expect(Math.abs(imageBox.height - canvas.height)).toBeLessThan(1);
      await page.mouse.move(
        canvas.x + canvas.width * 0.25,
        canvas.y + canvas.height * 0.25,
      );
      await page.mouse.down();
      await page.mouse.move(
        canvas.x + canvas.width * 0.75,
        canvas.y + canvas.height * 0.75,
      );
      await page.mouse.up();
      const region = (await selection
        .locator(".pointer-events-none")
        .boundingBox())!;
      expect(Math.abs(region.width / canvas.width - 0.5)).toBeLessThan(0.02);
      expect(Math.abs(region.height / canvas.height - 0.5)).toBeLessThan(0.02);
    }
    await page
      .getByLabel("Shelf photo")
      .setInputFiles("tests/fixtures/shelves/sh-01-reference.png");
    await page.getByRole("button", { name: "Use entire image" }).click();
    await page.locator(".roi-canvas").focus();
    // Match the frozen fixture's documented area with keyboard controls.
    for (let n = 0; n < 10; n++) await page.keyboard.press("Shift+ArrowLeft");
    for (let n = 0; n < 20; n++) await page.keyboard.press("Shift+ArrowUp");
    for (let n = 0; n < 5; n++) await page.keyboard.press("ArrowRight");
    for (let n = 0; n < 10; n++) await page.keyboard.press("ArrowDown");
    const save = page.getByRole("button", { name: "Save setup", exact: true });
    await page
      .getByRole("button", { name: "Remove photo of the full shelf" })
      .click();
    await expect(save).toBeDisabled();
    await page
      .getByLabel("Fully stocked photo")
      .setInputFiles("tests/fixtures/shelves/sh-01-full.png");
    await save.click();
    await expect(page).toHaveURL(/\/check$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Check stock",
    );
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Set up shelf",
    );
    await page.goForward();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Check stock",
    );
    await mainNav.getByRole("link", { name: "Shelves", exact: true }).click();
    await expect(page).toHaveURL(base + "/");
    await page.goto(base + "/shelves/" + id + "/check");
    await mainNav.getByRole("link", { name: "Shelves", exact: true }).click();
    await expect(page).toHaveURL(base + "/");
    async function assertComparison() {
      await expect(page.locator(".check-layout .photo-frame")).toHaveCount(2);
      const left = await page
        .locator(".check-layout .photo-frame")
        .first()
        .boundingBox();
      const right = await page
        .locator(".check-layout .photo-frame >> nth=1")
        .boundingBox();
      if (page.viewportSize()!.width >= 768)
        expect(Math.abs(left!.y - right!.y)).toBeLessThan(2);
      else expect(right!.y).toBeGreaterThan(left!.y);
      expect(Math.abs(left!.height - right!.height)).toBeLessThan(2);
    }
    await page.goto(`${base}/shelves/${id}/check`);
    await assertComparison();
    await expect(
      page.getByText("Take it from the same spot as the empty photo.", {
        exact: false,
      }),
    ).toBeVisible();
    await page.getByLabel("Shelf photo").setInputFiles({
      name: "invalid.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("invalid"),
    });
    await expect(page.locator("main [role=alert]")).toContainText(
      "Choose a PNG or JPEG",
    );
    await assertComparison();
    for (const [width, height] of [
      [160, 320],
      [320, 160],
    ]) {
      await page.getByLabel("Shelf photo").setInputFiles({
        name: "framing.png",
        mimeType: "image/png",
        buffer: await sharp({
          create: { width, height, channels: 3, background: "#bbb" },
        })
          .png()
          .toBuffer(),
      });
      await assertComparison();
      await expect(
        page.getByRole("img", { name: "Selected shelf photo preview" }),
      ).toHaveCSS("object-fit", "contain");
    }
    await page.evaluate(() => {
      document.body.style.zoom = "2";
    });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    await page.evaluate(() => {
      document.body.style.zoom = "";
    });
    async function check(name: string, status: string) {
      await page.goto(base + "/shelves/" + id + "/check");
      await page
        .getByLabel("Shelf photo")
        .setInputFiles("tests/fixtures/shelves/sh-01-" + name + ".png");
      await assertComparison();
      const endpoint = "**/api/shelves/" + id + "/analyses";
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(endpoint, async (route) => {
        await gate;
        await route.continue();
      });
      await page.getByRole("button", { name: /^Check stock$/ }).click();
      await expect(
        page.getByRole("button", {
          name: /^Checking stock…$/,
        }),
      ).toBeDisabled();
      await expect(page.locator("[role=status]")).toBeVisible();
      release();
      await expect(page).toHaveURL(base + "/shelves/" + id);
      await page.unroute(endpoint);
      await expect(resultBadge(page)).toHaveText(statusText(status), {
        timeout: 30000,
      });
      await page.goto(base);
      const card = page.getByRole("article");
      await expect(card.locator("[data-slot=badge]")).toHaveText(
        statusText(status),
      );
      await expect(card).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(card.locator("h2")).toHaveText("Test cereal shelf");
      await page.mouse.move(0, 0);
      // The title is the link to the shelf page.
      await expect(card.locator("h2 a")).toHaveCount(1);
      await expect(
        card.getByRole("link", { name: "Test cereal shelf", exact: true }),
      ).toHaveAttribute("href", `/shelves/${id}`);
      const headingBox = (await card.locator("h2").boundingBox())!;
      const badgeBox = (await card.locator("[data-slot=badge]").boundingBox())!;
      if (page.viewportSize()!.width < 400) {
        expect(badgeBox.y).toBeGreaterThanOrEqual(
          headingBox.y + headingBox.height,
        );
      } else {
        expect(badgeBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
        expect(Math.abs(badgeBox.y - headingBox.y)).toBeLessThan(2);
      }
      // No sentence restating the badge.
      await expect(
        card.getByText(
          /Stock looks sufficient|Stock is running low|Shelf is empty/,
        ),
      ).toHaveCount(0);
      await expect(
        card.getByRole("button", { name: "Delete shelf", exact: true }),
      ).toHaveCount(0);
      await expect(card.getByRole("link")).toHaveText([
        "Test cereal shelf",
        "Check stock",
      ]);
      await card
        .getByRole("link", { name: "Test cereal shelf", exact: true })
        .click();
      await expect(page).toHaveURL(base + "/shelves/" + id);
      if (status !== "Full") {
        await expect(
          page.getByText("This shelf needs restocking.", { exact: true }),
        ).toBeVisible();
      }
      await page.goto(base + "/shelves/" + id);
    }
    await page.goto(`${base}/shelves/${id}/check`);
    await page
      .getByLabel("Shelf photo")
      .setInputFiles("tests/fixtures/shelves/mismatched.png");
    await page.getByRole("button", { name: /^Check stock$/ }).click();
    await expect(page).toHaveURL(`${base}/shelves/${id}`);
    await expect(
      page.getByRole("heading", { name: "No valid result" }),
    ).toBeVisible();
    await expect(page.locator("main [role=alert]")).toHaveCount(1);
    await check("low", "Low");
    await page.goto(base + "/shelves/" + id + "/check");
    await page
      .getByLabel("Shelf photo")
      .setInputFiles("tests/fixtures/shelves/mismatched.png");
    await page.getByRole("button", { name: /^Check stock$/ }).click();
    await expect(page).toHaveURL(base + "/shelves/" + id);
    await expect(resultBadge(page)).toHaveText(statusText("Low"));
    await expect(
      page.getByText("Retake from the reference position", { exact: false }),
    ).toBeVisible();
    await expect(page.locator("main [role=alert]")).toHaveCount(1);
    await expect(
      page.getByRole("heading", { name: "Previous valid result" }),
    ).toBeVisible();
    await page.goto(base + "/alerts?show=review");
    await expect(
      page.getByRole("list", { name: "Alerts by shelf" }),
    ).toContainText("Photo needs review");
    await page.goto(base);
    await expect(page.locator("[role=article]")).toHaveCount(1);
    await expect(
      page
        .getByRole("article")
        .getByRole("link", { name: "Test cereal shelf", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("article").locator("[data-slot=badge]"),
    ).toHaveText(statusText("Low"));
    await expect(
      page.getByRole("combobox", { name: "Measured stock" }),
    ).toHaveCount(0);
    await page.reload();
    await expect(page.locator("[role=article]")).toHaveCount(1);
    await expect(page.getByRole("article").getByRole("link")).toHaveText([
      "Test cereal shelf",
      "Check stock",
    ]);
    await page
      .getByRole("link", { name: "Test cereal shelf", exact: true })
      .click();
    await expect(page).toHaveURL(`${base}/shelves/${id}`);
    await page.getByRole("link", { name: "Check stock", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Check stock",
    );
    await expect(page.locator(".workflow-progress")).toHaveCount(0);
    await expect(
      page.getByText("Match the saved reference framing.", { exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".notice.success, [role=status]")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Check stock", exact: true }),
    ).toBeDisabled();
    await page.goto(base + "/alerts");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Alerts");
    await check("full", "Full");
    await page.goto(base + "/alerts");
    await expect(
      page.getByText("No shelves need restocking.", { exact: true }),
    ).toBeVisible();
    await check("reference", "Empty");
    await page.goto(base);
    await expect(mainNav.getByRole("link")).toHaveText(["Shelves", "Help"]);
    await page.reload();
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(
      page.getByRole("article").locator("[data-slot=badge]"),
    ).toHaveText(statusText("Empty"));
    await expect(page.getByRole("article")).toHaveCount(1);
    await page.goto(base + "/shelves/" + id + "?setup=1");
    await expect(page).toHaveURL(/\/setup$/);
    await page.goto(base + "/help");
    await expect(
      page.getByRole("heading", { name: "How to use ShelfSense", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "/shelves/" + id);
    await expect(resultBadge(page)).toHaveText(statusText("Empty"));
    if (
      !(await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ))
    )
      throw Error("Mobile overflow");
    await check("low", "Low");
    const shelves = await (await fetch(base + "/api/shelves")).json();
    const identifier = shelves.find(
      (s: { id: string }) => s.id === id,
    ).identifier;
    // Real local uploader: stable-file checks, restart deduplication and source retention.
    const { FolderMonitor } = await import("./watch");
    const folder = dir + "/inbox";
    await mkdir(folder + "/" + identifier, { recursive: true });
    const { writeFile, access } = await import("node:fs/promises");
    await writeFile(
      folder + "/" + identifier + "/photo.png",
      await readFile("tests/fixtures/shelves/sh-01-low.png"),
    );
    const history = async () =>
        (await (await fetch(`${base}/api/shelves/${id}/analyses`)).json())
          .length,
      before = await history(),
      worker = new FolderMonitor(folder, base);
    await worker.scan();
    await worker.scan();
    if ((await history()) !== before + 1) throw Error("Watcher did not ingest");
    const restart = new FolderMonitor(folder, base);
    await restart.scan();
    await restart.scan();
    if ((await history()) !== before + 1)
      throw Error("Watcher duplicated ingestion");
    await access(folder + "/" + identifier + "/photo.png");
    console.log(
      "PASS: stock checks, restocking, verification and folder ingestion",
    );

    // Exercise actual production CSS with several cards without changing stored shelves.
    const layoutContext = await browser.newContext({
      extraHTTPHeaders: signIn,
    });
    const layoutPage = await layoutContext.newPage();
    const shelf = await (await fetch(`${base}/api/shelves/${id}`)).json();
    const summary = (
      await (await fetch(`${base}/api/overview`)).json()
    ).shelves.find((s: { id: string }) => s.id === id);
    const layoutShelves = Array.from({ length: 6 }, (_, index) => ({
      ...summary,
      id: `${id}-layout-${index}`,
      name:
        index === 0
          ? "BreakfastCerealsAndPantryEssentials".repeat(3)
          : `Shelf ${index + 1}`,
      location:
        index === 0
          ? "UpperShelfAtTheFrontOfTheStore".repeat(4)
          : `Aisle ${index + 1}`,
      last_error:
        index === 2
          ? "This photo's shape doesn't match the setup photo. Use the same camera, held the same way. Retake from the reference position."
          : null,
    }));
    await layoutPage.route(/\/api\/overview$/, (route) =>
      route.fulfill({
        json: { last_analysis_at: null, shelves: layoutShelves },
      }),
    );
    async function verifyTypographyAndReadingWidth() {
      expect(
        await layoutPage.evaluate(async () => {
          const faces = await document.fonts.load('20px "Noto Sans"');
          return (
            faces.length > 0 && faces.every((face) => face.status === "loaded")
          );
        }),
      ).toBe(true);
      await expect(layoutPage.locator("body")).toHaveCSS(
        "font-family",
        /Noto Sans/,
      );
      await expect(
        layoutPage
          .getByRole("link", { name: "ShelfSense home" })
          .locator("span"),
      ).toHaveCSS("font-family", /Bitstream Charter/);
      for (const element of await layoutPage
        .locator("nav a, button, input, select, .card-location, figcaption")
        .all()) {
        await expect(element).toHaveCSS("font-family", /Noto Sans/);
      }
      for (const badge of await layoutPage.locator("[data-slot=badge]").all()) {
        await expect(badge).toHaveCSS("font-family", /Noto Sans/);
      }
      await expect(layoutPage.locator("h1")).toHaveCount(1);
      await expect(layoutPage.locator("h1")).toHaveCSS("font-size", "28px");
      await expect(layoutPage.locator("h1")).toHaveCSS("font-weight", "400");
      for (const heading of await layoutPage.locator("h2").all()) {
        await expect(heading).toHaveCSS("font-size", "18px");
      }
      for (const link of await layoutPage
        .locator('nav[aria-label="Main navigation"] a')
        .all()) {
        await layoutPage.mouse.move(0, 0);
        const background = await link.evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        );
        await link.hover();
        await expect(link).toHaveCSS("text-decoration-line", "underline");
        await expect(link).toHaveCSS("background-color", background);
      }
      const reading = await layoutPage
        .locator(".reading-container, main.collection-page")
        .first()
        .boundingBox();
      expect(reading).not.toBeNull();
      expect(reading!.width).toBeLessThanOrEqual(1600);
      const viewport = layoutPage.viewportSize()!;
      expect(
        Math.abs(reading!.x * 2 + reading!.width - viewport.width),
      ).toBeLessThan(2);
      expect(
        await layoutPage.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    for (const width of [
      1920, 1440, 1280, 1024, 768, 640, 639, 390, 360, 320,
    ]) {
      await layoutPage.setViewportSize({ width, height: 1100 });
      for (const path of ["/"]) {
        await layoutPage.goto(base + path);
        const cards = layoutPage.locator("[role=article]");
        await expect(cards).toHaveCount(6);
        for (const card of await cards.all()) {
          // One link to the shelf (its title) and one primary action.
          await expect(card.getByRole("link")).toHaveCount(2);
          await expect(card.getByRole("link").first()).toHaveAttribute(
            "href",
            /^\/shelves\/[^/]+$/,
          );
        }
        const boxes = await cards.evaluateAll((cards) =>
          cards.map((card) => {
            const { x, y, width } = card.getBoundingClientRect();
            return { x, y, width };
          }),
        );
        const row = boxes.filter((box) => Math.abs(box.y - boxes[0].y) < 2);
        for (const box of boxes)
          expect(box.width).toBeGreaterThanOrEqual(Math.min(320, width - 64));
        for (const box of row)
          expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(2);
        await expect(
          layoutPage.getByRole("navigation", { name: "Shelf tasks" }),
        ).toHaveCount(0);
        await expect(layoutPage.getByRole("searchbox")).toHaveCount(0);
        await expect(layoutPage.getByRole("combobox")).toHaveCount(0);
        await verifyTypographyAndReadingWidth();
        await expect(layoutPage.locator(".alert-evidence")).toHaveCount(0);
        if ([1440, 1280, 768, 390, 360].includes(width)) {
          await layoutPage.mouse.move(0, 0);
          await layoutPage.evaluate(() => window.scrollTo(0, 0));
          await layoutPage.screenshot({
            path: `/tmp/shelfsense-ui-shelves-${width}.png`,
            fullPage: true,
          });
        }
      }
      for (const path of [
        "/help",
        "/shelves/new",
        `/shelves/${id}`,
        `/shelves/${id}/setup`,
        `/shelves/${id}/check`,
      ]) {
        await layoutPage.goto(base + path);
        if (path.includes(id)) {
          await expect(
            layoutPage.getByText("Test cereal shelf", { exact: false }).first(),
          ).toBeVisible();
        }
        if (path.endsWith("/setup") || path.endsWith("/check")) {
          const panels = layoutPage.locator(".workflow-panel");
          await expect(panels).toHaveCount(2);
          const first = (await panels.nth(0).boundingBox())!;
          const second = (await panels.nth(1).boundingBox())!;
          if (width >= 768) {
            expect(Math.abs(first.y - second.y)).toBeLessThan(2);
            expect(second.x).toBeGreaterThan(first.x);
          } else {
            expect(second.y).toBeGreaterThan(first.y);
          }
          await expect(layoutPage.getByLabel("Shelf photo")).toHaveCSS(
            "opacity",
            "0",
          );
          if ([1440, 390].includes(width)) {
            await layoutPage.screenshot({
              path: `/tmp/shelfsense-ui-${path.endsWith("/setup") ? "setup" : "check"}-${width}.png`,
              fullPage: true,
            });
          }
        }
        if (path === `/shelves/${id}`) {
          await expect(
            layoutPage.locator("button:has(svg.lucide-info)"),
          ).toHaveCount(0);
        }
        if (path === `/shelves/${id}` && [1440, 390].includes(width)) {
          await layoutPage.screenshot({
            path: `/tmp/shelfsense-ui-detail-${width}.png`,
            fullPage: true,
          });
          await layoutPage
            .getByRole("button", { name: "Shelf actions", exact: true })
            .click();
          await expect(
            layoutPage.getByRole("menuitem", { name: "Delete shelf" }),
          ).toBeVisible();
          await layoutPage.screenshot({
            path: `/tmp/shelfsense-ui-menu-${width}.png`,
            fullPage: true,
          });
          await layoutPage.keyboard.press("Escape");
        }
        const progress = layoutPage.getByRole("navigation", {
          name: /progress/,
        });
        if (await progress.count()) {
          await expect(progress.locator('[aria-current="step"]')).toHaveCount(
            1,
          );
          for (const marker of await progress
            .locator("[data-step-marker]")
            .all()) {
            const geometry = await marker.evaluate((el) => {
              const style = getComputedStyle(el),
                rect = el.getBoundingClientRect();
              return {
                width: rect.width,
                height: rect.height,
                display: style.display,
                align: style.alignItems,
                justify: style.justifyItems,
                line: style.lineHeight,
              };
            });
            expect(geometry).toEqual({
              width: 32,
              height: 32,
              display: "grid",
              align: "center",
              justify: "center",
              line: "14px",
            });
          }
        }
        await verifyTypographyAndReadingWidth();
        await expect(layoutPage.locator("body")).toHaveCSS("font-size", "16px");
        await expect(layoutPage.locator("body")).toHaveCSS(
          "line-height",
          "24px",
        );
        await expect(layoutPage.locator("body")).toHaveCSS(
          "font-family",
          /Noto Sans/,
        );
        if (path === "/help") {
          await expect(layoutPage.locator("main p").first()).toHaveCSS(
            "font-family",
            /Bitstream Charter/,
          );
          await expect(layoutPage.locator("main ol")).toHaveCSS(
            "font-family",
            /Bitstream Charter/,
          );
          await expect(layoutPage.locator("h1")).toHaveCSS(
            "font-family",
            /Noto Sans/,
          );
          expect(
            await layoutPage.evaluate(
              async () =>
                (await document.fonts.load('20px "Bitstream Charter"')).length,
            ),
          ).toBeGreaterThan(0);
        }
        if (path === "/help" && [1440, 390].includes(width)) {
          await layoutPage.screenshot({
            path: `/tmp/shelfsense-ui-help-${width}.png`,
            fullPage: true,
          });
        }
      }
    }
    for (const path of [
      "/",
      "/help",
      "/shelves/new",
      "/shelves/" + id + "/setup",
      "/shelves/" + id + "/check",
    ]) {
      await layoutPage.setViewportSize({ width: 1280, height: 1100 });
      await layoutPage.goto(base + path);
      await expect(layoutPage.locator("h1")).toBeVisible();
      const { violations } = await new AxeBuilder({ page: layoutPage })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(violations, "Accessibility: " + path).toEqual([]);
    }
    const touchContext = await browser.newContext({
      viewport: { width: 360, height: 800 },
      hasTouch: true,
      isMobile: true,
      extraHTTPHeaders: signIn,
    });
    const touchPage = await touchContext.newPage();
    await touchPage.goto(base + "/shelves/" + id + "/check");
    await expect(
      touchPage.getByText("Take it from the same spot as the empty photo.", {
        exact: false,
      }),
    ).toBeVisible();
    await touchPage.goto(base);
    await touchPage
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Help" })
      .tap();
    await expect(touchPage).toHaveURL(base + "/help");
    await touchPage.route(/\/api\/overview$/, (route) =>
      route.fulfill({
        json: { last_analysis_at: null, shelves: layoutShelves },
      }),
    );
    await touchPage.route(`**/api/shelves/${id}`, (route) =>
      route.fulfill({
        json: {
          ...shelf,
          name: layoutShelves[0].name,
          location: layoutShelves[0].location,
        },
      }),
    );
    for (const viewport of [
      { width: 320, height: 640 },
      { width: 390, height: 844 },
      { width: 667, height: 375 },
    ]) {
      await touchPage.setViewportSize(viewport);
      for (const path of ["/", `/shelves/${id}`]) {
        await touchPage.goto(base + path);
        await expect(
          touchPage
            .getByRole("heading", { level: path === "/" ? 2 : 1 })
            .first(),
        ).toBeVisible();
        await expect
          .poll(() =>
            touchPage.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        for (const control of await touchPage
          .locator("nav a, main a[data-slot=button], main button")
          .all()) {
          const bounds = (await control.boundingBox())!;
          expect(bounds.height).toBeGreaterThanOrEqual(44);
          expect(bounds.width).toBeGreaterThanOrEqual(44);
          expect(bounds.x).toBeGreaterThanOrEqual(0);
          expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
        }
        if (path === "/") {
          // The task tabs are gone; nothing extra competes with the cards.
          await expect(touchPage.locator(".task-filters")).toHaveCount(0);
        }
      }
      await touchPage
        .getByRole("button", { name: "Shelf actions", exact: true })
        .tap();
      const menu = touchPage.getByRole("menu");
      await expect(menu).toBeVisible();
      const bounds = (await menu.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
      await expect(
        menu.getByRole("menuitem", { name: "Delete shelf" }),
      ).toBeVisible();
      await touchPage.keyboard.press("Escape");
      await expect(menu).not.toBeVisible();
    }
    await touchContext.close();
    await layoutContext.close();
    console.log(
      "PASS: responsive layouts and accessibility across existing workflows",
    );
    await page.goto(`${base}/shelves/${id}`);
    // A saved arrangement photo flags a mixed-up shelf on the dashboard and shelf page.
    const existingShelf = await (
      await fetch(base + "/api/shelves/" + id)
    ).json();
    const placementReference = new FormData();
    placementReference.append(
      "file",
      new Blob([await readFile("tests/fixtures/shelves/sh-01-full.png")], {
        type: "image/png",
      }),
      "full.png",
    );
    placementReference.append(
      "calibration_version",
      String(existingShelf.calibration_version),
    );
    expect(
      (
        await fetch(base + "/api/shelves/" + id + "/placement", {
          method: "POST",
          body: placementReference,
        })
      ).status,
    ).toBe(200);
    const misplacedPhoto = new FormData();
    misplacedPhoto.append(
      "file",
      new Blob([await readFile("tests/fixtures/shelves/sh-01-misplaced.png")], {
        type: "image/png",
      }),
      "current.png",
    );
    const placementCheck = await fetch(
      base + "/api/shelves/" + id + "/analyses",
      { method: "POST", body: misplacedPhoto },
    );
    expect(placementCheck.status).toBe(201);
    expect((await placementCheck.json()).placement_result.status).toBe(
      "Placement review",
    );
    await page.goto(base + "/?view=placement");
    // Unknown views are ignored: every shelf is listed, with no task tabs.
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.locator(".task-filters")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Review product placement", exact: true }),
    ).toHaveCount(0);
    await page.goto(base + "/alerts?show=review");
    await expect(
      page.getByRole("list", { name: "Alerts by shelf" }),
    ).toContainText("Possible misplaced items");
    await page.goto(base + "/help");
    await expect(
      page.getByRole("heading", { name: "How to use ShelfSense", exact: true }),
    ).toBeVisible();
    await page.goto(base + "/shelves/" + id + "/check");
    await expect(
      page.getByRole("heading", { name: "Check stock", exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/placement/i)).toHaveCount(0);
    await page.goto(base + "/shelves/" + id + "?arrangement=1");
    await expect(resultBadge(page)).toHaveText(statusText("Full"));
    await expect(
      page.locator("#placement-setup, #placement-result"),
    ).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Product arrangement" }),
    ).toContainText("Possible misplaced items");
    const { violations: detailViolations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(detailViolations, "Shelf details accessibility").toEqual([]);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1100 });
      await expect(page.locator("h1")).toBeVisible();
      // No info dialog on the shelf page; actions live in the "..." menu.
      await expect(
        page.getByRole("button", { name: "Shelf guide and details" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Shelf actions", exact: true }),
      ).toBeVisible();
      await page.locator("h1").click();
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
      await page.screenshot({
        path: "/tmp/shelfsense-stock-detail-" + width + ".png",
        fullPage: true,
      });
    }
    // Delete is only reachable from the "..." menu.
    await expect(
      page.getByRole("button", { name: "Delete shelf", exact: true }),
    ).toHaveCount(0);
    const openDelete = async () => {
      await page.getByRole("button", { name: "Shelf actions" }).click();
      await page.getByRole("menuitem", { name: "Delete shelf" }).click();
    };
    await openDelete();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.screenshot({
      path: "/tmp/shelfsense-ui-delete-dialog.png",
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).not.toBeVisible();
    await expect(
      page.getByRole("button", { name: "Shelf actions" }),
    ).toBeFocused();
    await expect(page).toHaveURL(`${base}/shelves/${id}?arrangement=1`);
    await openDelete();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete shelf", exact: true })
      .click();
    await expect(page).toHaveURL(base + "/");
    await expect(
      page.getByText("Add your first shelf", { exact: false }),
    ).toBeVisible();
    if ((await fetch(`${base}/api/shelves/${id}`)).status !== 404)
      throw Error("Deleted shelf is still available");
    if (errors.length) throw Error(errors.join("; "));
    console.log(
      "PASS: empty workspace, create/setup/check pages, real uploads, alerts and verification, URL filters, Back/Forward, keyboard area selection, folder restart deduplication; responsive layouts across ten widths; misplaced items flagged on the dashboard and shelf page; accessible mobile/desktop shelf details.",
    );
  } finally {
    await browser?.close();
    if (server?.exitCode === null) {
      server.kill("SIGTERM");
      await new Promise((done) => server!.once("exit", done));
    }
    closeSync(log);
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e.stack || e.message);
  process.exitCode = 1;
});

/** Badge in the shelf page result card; excludes the Check history rows. */
function resultBadge(page: Page) {
  return page
    .getByRole("region")
    .filter({
      has: page.getByRole("heading", {
        name: /^(Latest result|Previous valid result|No valid result)$/,
      }),
    })
    .locator("[data-slot=badge]");
}

/** A stock badge's text: the label, followed by how stocked it read when that is known. */
function statusText(label: string) {
  return new RegExp(`^${label}\\s*(·\\s*\\d+%)?$`);
}
