import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { watcherAuthorization } from "../scripts/watch";

async function withState(run: (path: string) => void) {
  const dir = await mkdtemp(join(tmpdir(), "shelfsense-watch-"));
  const path = join(dir, "state.json");
  await writeFile(
    path,
    JSON.stringify({ operator: { username: "staff", password: "secret" } }),
  );
  try {
    run(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const saved = "Basic " + Buffer.from("staff:secret").toString("base64");

test("the watcher signs in to a local app with the saved staff password", () =>
  withState((path) => {
    for (const url of ["http://127.0.0.1:3000", "http://localhost:3001"])
      assert.equal(watcherAuthorization(url, {}, path), saved);
  }));

test("the saved staff password is never sent to another host", () =>
  withState((path) => {
    for (const url of [
      "https://shelfsense.example.com",
      "http://192.168.1.20:3000",
      "http://127.0.0.1.example.com",
    ])
      assert.equal(watcherAuthorization(url, {}, path), undefined);
  }));

test("explicit SHELFSENSE_AUTHORIZATION wins, and a missing file is fine", () =>
  withState((path) => {
    const env = { SHELFSENSE_AUTHORIZATION: "Basic abc" };
    assert.equal(
      watcherAuthorization("https://x.test", env, path),
      "Basic abc",
    );
    assert.equal(
      watcherAuthorization("http://127.0.0.1:3000", {}, path + ".missing"),
      undefined,
    );
  }));
