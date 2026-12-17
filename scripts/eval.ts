/** `npm run eval`: per-zone accuracy on the retail photo set. Exits 1 below the target. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { evaluate, parseManifest, shortfalls } from "./retail-eval";

const TARGET = 0.85;
const folder = process.argv[2] ?? "tests/fixtures/retail";
const path = `${folder}/manifest.json`;

async function main() {
  if (!existsSync(path)) {
    console.log(
      `SKIPPED: no ${path}. Accuracy has NOT been measured. See ${folder}/README.md to add the photos.`,
    );
    return;
  }
  const result = await evaluate(
    parseManifest(JSON.parse(await readFile(path, "utf8"))),
    folder,
  );
  for (const miss of result.misses)
    console.log(
      `wrong  ${miss.where}: expected ${miss.expected}, got ${miss.predicted} (${miss.detail})`,
    );
  console.log("\nConfusion matrix (rows: counted by hand, columns: detector)");
  console.table(result.matrix);
  console.log(
    `Accuracy: ${(result.accuracy * 100).toFixed(1)}% (${result.correct}/${result.total} zones, ${result.images} photos, ${result.sets} setups). Target: ${TARGET * 100}%.`,
  );
  const problems = [
    ...shortfalls(result),
    ...(result.accuracy < TARGET ? ["accuracy is below the target"] : []),
  ];
  for (const problem of problems) console.error(`FAIL: ${problem}`);
  if (problems.length) process.exitCode = 1;
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exitCode = 1;
});
