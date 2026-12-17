import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { pool, transaction, query, insert } from "../src/server/database";
import { cleanup } from "../src/server/storage";
import { deleteShelfRecords } from "../src/server/shelves";
export async function initialize() {
  return transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(762410)");
    const current = (
      await query("SELECT * FROM stores ORDER BY created_at,id", [], c)
    )[0];
    if ((await query("SELECT id FROM stores", [], c)).length > 1)
      throw Error(
        "Multiple stores found; shared store initialization is ambiguous.",
      );
    if (current) return current.id;
    const now = new Date();
    return (
      await insert(
        "stores",
        {
          id: randomUUID(),
          name: "ShelfSense store",
          location: "Shared store",
          demo: false,
          created_at: now,
          updated_at: now,
        },
        c,
      )
    ).id;
  });
}
export async function resetDemo() {
  const keys = await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(762410)");
    const keys: string[] = [];
    const shelves = await query(
      // Presentation sample shelves are removed only by `npm run sample-data -- remove`.
      "SELECT * FROM shelves WHERE demo=true AND identifier NOT LIKE 'sample-%' FOR UPDATE",
      [],
      c,
    );
    for (const s of shelves) {
      if (
        (
          await query(
            "SELECT id FROM image_assets WHERE shelf_id=$1 AND demo=false LIMIT 1",
            [s.id],
            c,
          )
        ).length
      ) {
        console.log(`Preserved ${s.identifier}: contains user-owned images.`);
        continue;
      }
      keys.push(...(await deleteShelfRecords(s.id, c)));
    }
    return keys;
  });
  await cleanup(keys);
}
async function resetAndSeedDemo() {
  await resetDemo();
  const { loadDemoSet, seedDemo } = await import("./demo-data");
  const set = await loadDemoSet();
  await seedDemo(set);
  console.log(
    `Demo shelf is ready and reads Full.\n  Depleted photo: ${set.depleted}\n  Full photo:     ${set.stocked}`,
  );
}
if (process.argv[1]?.endsWith("maintenance.ts")) {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const cmd = process.argv[2];
  const work =
    cmd === "initialize"
      ? initialize()
      : cmd === "reset-demo" && process.argv.includes("--yes")
        ? resetAndSeedDemo()
        : Promise.reject(Error("Use initialize or reset-demo --yes"));
  work
    .then(() => console.log("Maintenance complete; user-owned data preserved."))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => pool().end());
}
