import { test, mock } from "node:test";
import assert from "node:assert/strict";
import {
  alertMessage,
  sendAlerts,
  type AlertEvent,
} from "../src/server/notify";

const event: AlertEvent = {
  shelfId: "abc",
  title: "Cereal · Top row",
  severity: "Empty",
  percentOfFull: 4,
};

function captureFetch() {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response("ok");
  });
  return calls;
}

test("the message names the zone, its level and a link to the shelf", () => {
  assert.equal(
    alertMessage(event, "https://shop.example"),
    "ShelfSense: Cereal · Top row is Empty (4% of full). https://shop.example/shelves/abc",
  );
});

test("Telegram gets the message in the chat that was configured", async (t) => {
  t.after(() => mock.restoreAll());
  const calls = captureFetch();
  await sendAlerts([event], "https://shop.example", {
    TELEGRAM_BOT_TOKEN: "123:abc",
    TELEGRAM_CHAT_ID: "-100",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.telegram.org/bot123:abc/sendMessage");
  assert.equal(calls[0].body.chat_id, "-100");
  assert.match(String(calls[0].body.text), /Top row is Empty/);
});

test("nothing is sent when no channel is configured", async (t) => {
  t.after(() => mock.restoreAll());
  const calls = captureFetch();
  await sendAlerts([event], "https://shop.example", {});
  assert.equal(calls.length, 0);
});

test("a plain-http webhook on another machine is refused", async (t) => {
  t.after(() => mock.restoreAll());
  const calls = captureFetch();
  mock.method(console, "error", () => {});
  await sendAlerts([event], "https://shop.example", {
    ALERT_WEBHOOK_URL: "http://hooks.example/x",
  });
  assert.equal(calls.length, 0);
});

test("an issue message says what is wrong and links to the shelf", () => {
  assert.equal(
    alertMessage(
      { shelfId: "abc", title: "Cereal", issue: "possible misplaced items" },
      "https://shop.example",
    ),
    "ShelfSense: Cereal: possible misplaced items. https://shop.example/shelves/abc",
  );
});
