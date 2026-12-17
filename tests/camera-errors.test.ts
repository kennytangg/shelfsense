import { test } from "node:test";
import assert from "node:assert/strict";
import { cameraErrorMessage } from "../src/components/camera-errors";

const named = (name: string) => Object.assign(new Error("x"), { name });

test("each common camera failure tells staff what to do", () => {
  assert.match(cameraErrorMessage(named("NotAllowedError")), /blocked/);
  assert.match(cameraErrorMessage(named("NotFoundError")), /No camera/);
  assert.match(cameraErrorMessage(named("NotReadableError")), /another app/);
  assert.match(cameraErrorMessage("anything"), /upload a photo instead/);
});

test("a page without camera support is explained", () => {
  assert.match(cameraErrorMessage(named("Unsupported")), /localhost or https/);
});
