import { test } from "node:test";
import assert from "node:assert/strict";
import { credentialsMatch } from "../src/server/operator-credentials";

const basic = (pair: string) => "Basic " + Buffer.from(pair).toString("base64");

test("only the exact operator credentials match", () => {
  assert.equal(credentialsMatch(basic("op:secret"), "op", "secret"), true);
  for (const header of [
    null,
    "",
    "Basic",
    "Bearer abc",
    basic("op:wrong"),
    basic("other:secret"),
    basic("op:secret "),
    basic("op:secre"),
    basic("op:secret:extra"),
    basic("op:secretsecret"),
  ])
    assert.equal(credentialsMatch(header, "op", "secret"), false, `${header}`);
});

test("passwords containing colons and non-ASCII characters still match", () => {
  assert.equal(credentialsMatch(basic("op:a:b:c"), "op", "a:b:c"), true);
  assert.equal(
    credentialsMatch(basic("opé:pässwörd"), "opé", "pässwörd"),
    true,
  );
});
