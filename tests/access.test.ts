import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
test("hosted access fails closed and requires operator credentials", () => {
  const saved = {
    vercel: process.env.VERCEL,
    user: process.env.OPERATOR_USERNAME,
    password: process.env.OPERATOR_PASSWORD,
  };
  try {
    process.env.VERCEL = "1";
    delete process.env.OPERATOR_USERNAME;
    delete process.env.OPERATOR_PASSWORD;
    assert.equal(proxy(new NextRequest("https://example.test")).status, 503);
    process.env.OPERATOR_USERNAME = "operator";
    process.env.OPERATOR_PASSWORD = "test-only-password";
    assert.equal(
      proxy(new NextRequest("https://example.test/api/health")).status,
      401,
    );
    assert.equal(
      proxy(
        new NextRequest("https://example.test/media/test.png", {
          headers: {
            Authorization:
              "Basic " +
              Buffer.from("operator:test-only-password").toString("base64"),
          },
        }),
      ).status,
      200,
    );
    // Wrong or malformed credentials never pass.
    for (const header of [
      "Basic " + Buffer.from("operator:wrong").toString("base64"),
      "Basic " + Buffer.from("operator:test-only-passwor").toString("base64"),
      "Bearer test-only-password",
    ])
      assert.equal(
        proxy(
          new NextRequest("https://example.test/api/shelves", {
            headers: { Authorization: header },
          }),
        ).status,
        401,
      );
  } finally {
    for (const [key, value] of Object.entries({
      VERCEL: saved.vercel,
      OPERATOR_USERNAME: saved.user,
      OPERATOR_PASSWORD: saved.password,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

function withEnv(values: Record<string, string | undefined>, run: () => void) {
  const apply = (next: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  const saved = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  apply(values);
  try {
    run();
  } finally {
    apply(saved);
  }
}
const local = (path: string, password?: string) =>
  proxy(
    new NextRequest(`http://127.0.0.1:3000${path}`, {
      headers: password
        ? {
            Authorization:
              "Basic " + Buffer.from(`staff:${password}`).toString("base64"),
          }
        : {},
    }),
  );

test("the staff sign-in also applies when running locally", () => {
  withEnv(
    {
      VERCEL: undefined,
      OPERATOR_USERNAME: "staff",
      OPERATOR_PASSWORD: "local-test-password",
    },
    () => {
      for (const path of ["/", "/api/overview", "/media/photo.png"]) {
        assert.equal(local(path).status, 401, path);
        assert.equal(local(path, "wrong").status, 401, path);
        assert.equal(local(path, "local-test-password").status, 200, path);
      }
    },
  );
});

test("a local server started without credentials stays closed and says how to start it", async () => {
  let response!: Response;
  withEnv(
    {
      VERCEL: undefined,
      OPERATOR_USERNAME: undefined,
      OPERATOR_PASSWORD: undefined,
    },
    () => {
      response = local("/");
    },
  );
  assert.equal(response.status, 503);
  assert.match(await response.text(), /npm run dev/);
});
