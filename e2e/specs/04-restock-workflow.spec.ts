import { test, expect } from "../support/test";
import { SHELF_IMAGES } from "../support/fixtures";
import { ShelfApi } from "../support/api";
import { checkStock, resultBadge, statusText } from "../support/ui";

test.describe("Restock workflow", () => {
  test("a Full photo resolves the open task directly", async ({
    page,
    request,
  }) => {
    const api = new ShelfApi(request);
    const shelf = await api.createCalibrated("Restock shelf", "Aisle 3");
    await api.check(shelf.id, "low");
    const [task] = await api.alertsFor(shelf.id);
    expect(task.state).toBe("Open");

    await page.goto(`/shelves/${shelf.id}`);
    await expect(resultBadge(page)).toHaveText(statusText("Low"));
    await expect(page.getByText("This shelf needs restocking.")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Check stock", exact: true }),
    ).toHaveAttribute("href", `/shelves/${shelf.id}/check`);

    await page.goto("/alerts");
    const alert = page
      .getByRole("list", { name: "Alerts by shelf" })
      .getByRole("listitem")
      .filter({ hasText: "Restock shelf" });
    await expect(alert.locator("[data-slot=badge]")).toHaveText(
      statusText("Low"),
    );
    await alert.getByRole("link").click();
    await expect(page).toHaveURL(`/shelves/${shelf.id}`);
    await page.getByRole("link", { name: "Check stock", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Check stock",
    );

    // A fresh Full photo resolves the task directly.
    await page.getByLabel("Shelf photo").setInputFiles(SHELF_IMAGES.full);
    await page
      .getByRole("button", { name: "Check stock", exact: true })
      .click();
    await expect(page).toHaveURL(`/shelves/${shelf.id}`);
    await expect(resultBadge(page)).toHaveText(statusText("Full"));
    await expect(page.getByText("This shelf needs restocking.")).toHaveCount(0);
    const [resolved] = await api.alertsFor(shelf.id);
    expect(resolved.id).toBe(task.id);
    expect(resolved.state).toBe("Resolved");
    expect(resolved.resolution_reason).toBe("Verified full");
    expect(await api.alertsFor(shelf.id)).toHaveLength(1);
  });

  test("a Low photo after Full opens a fresh task", async ({
    page,
    request,
  }) => {
    const api = new ShelfApi(request);
    const shelf = await api.createCalibrated("Still low shelf", "Aisle 3");
    await api.check(shelf.id, "low");
    const [first] = await api.alertsFor(shelf.id);
    await api.check(shelf.id, "full");
    const [resolved] = await api.alertsFor(shelf.id);
    expect(resolved.state).toBe("Resolved");

    await checkStock(page, shelf.id, SHELF_IMAGES.low);
    await expect(resultBadge(page)).toHaveText(statusText("Low"));
    await expect(page.getByText("This shelf needs restocking.")).toBeVisible();
    const tasks = await api.alertsFor(shelf.id);
    const openTasks = tasks.filter((task) => task.state === "Open");
    expect(openTasks).toHaveLength(1);
    expect(openTasks[0].id).not.toBe(first.id);
  });
});
