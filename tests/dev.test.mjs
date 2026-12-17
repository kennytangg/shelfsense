import { test, expect } from "@jest/globals";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureOperator } from "../scripts/local-credentials.mjs";
import { postgres, updateDatabaseUrl } from "../scripts/dev.mjs";

test("uses a dedicated PostgreSQL container and volume away from the shared port", () => {
  expect(postgres.container).toBe("shelfsense-postgres");
  expect(postgres.volume).toBe("shelfsense_pg");
  expect(postgres.port).toBe(5433);
  expect(postgres.image).toBe("postgres:16-alpine");
});

test("updates database configuration while preserving media settings and comments", () => {
  expect(
    updateDatabaseUrl(
      "# local\nDATABASE_URL=old\nMEDIA_DIR=/tmp/media\n",
      "new",
    ),
  ).toBe("# local\nDATABASE_URL=new\nMEDIA_DIR=/tmp/media\n");
  expect(updateDatabaseUrl("", "new")).toBe("\nDATABASE_URL=new\n");
});

function inTempState(run) {
  const dir = mkdtempSync(join(tmpdir(), "shelfsense-creds-"));
  try {
    run(join(dir, ".shelfsense-dev.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a staff password is created once and kept in a private file", () => {
  inTempState((path) => {
    const first = ensureOperator(path, {});
    expect(first.username).toBe("staff");
    expect(first.password.length).toBeGreaterThanOrEqual(12);
    expect(ensureOperator(path, {})).toEqual(first);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});

test("adding the staff password keeps the saved database password", () => {
  inTempState((path) => {
    writeFileSync(path, JSON.stringify({ password: "database-secret" }));
    ensureOperator(path, {});
    expect(JSON.parse(readFileSync(path, "utf8")).password).toBe(
      "database-secret",
    );
  });
});

test("credentials from the environment win and are not written to disk", () => {
  inTempState((path) => {
    const env = { OPERATOR_USERNAME: "kim", OPERATOR_PASSWORD: "chosen" };
    expect(ensureOperator(path, env)).toEqual({
      username: "kim",
      password: "chosen",
    });
    expect(() => readFileSync(path)).toThrow();
  });
});

test("setting only one of the two credentials is an error", () => {
  inTempState((path) => {
    expect(() => ensureOperator(path, { OPERATOR_PASSWORD: "x" })).toThrow(
      /both/,
    );
  });
});
