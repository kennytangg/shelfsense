import { test, expect } from "../support/test";
import { ShelfApi } from "../support/api";
import { SHELF_IMAGES } from "../support/fixtures";
import { checkStock, resultBadge, statusText } from "../support/ui";

test("checking a photo that was used before gives that photo's result again", async ({
  page,
  request,
}) => {
  const api = new ShelfApi(request);
  await api.removeAll();
  const shelf = await api.create("Cereal", "Aisle 2");
  await api.calibrate(shelf.id, "empty", { stocked: "full" });

  await checkStock(page, shelf.id, SHELF_IMAGES.low);
  await expect(resultBadge(page)).toHaveText(statusText("Low"));
  await checkStock(page, shelf.id, SHELF_IMAGES.empty);
  await expect(resultBadge(page)).toHaveText(statusText("Empty"));
  await checkStock(page, shelf.id, SHELF_IMAGES.low);
  await expect(resultBadge(page)).toHaveText(statusText("Low"));
  await expect(page.getByText("already checked")).toHaveCount(0);
});
