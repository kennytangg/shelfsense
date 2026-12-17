import { test as base, expect } from "@playwright/test";
import { ENV, requiredEnv, staffHeaders } from "./state";

/** Playwright test against the server started by global setup, signed in as staff. */
export const test = base.extend({
  baseURL: async ({}, use) => {
    await use(requiredEnv(ENV.baseUrl));
  },
  extraHTTPHeaders: async ({}, use) => {
    await use(staffHeaders());
  },
});
export { expect };
