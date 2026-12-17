/** The signed cookie that keeps staff signed in after they use the login page. */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "shelfsense_session";
export const SESSION_SECONDS = 7 * 24 * 60 * 60;

/** Keyed by the operator credentials, so changing the password signs everyone out. */
function signature(expires: number, username: string, password: string) {
  return createHmac("sha256", JSON.stringify([username, password]))
    .update(`shelfsense-session:${expires}`)
    .digest();
}

export function createSession(
  username: string,
  password: string,
  now = Date.now(),
): string {
  const expires = Math.floor(now / 1000) + SESSION_SECONDS;
  return `${expires}.${signature(expires, username, password).toString("base64url")}`;
}

export function sessionValid(
  value: string | undefined,
  username: string,
  password: string,
  now = Date.now(),
): boolean {
  const [time, mac, ...rest] = (value ?? "").split(".");
  if (!mac || rest.length || !/^\d+$/.test(time)) return false;
  const expires = Number(time);
  if (expires * 1000 <= now) return false;
  const given = Buffer.from(mac, "base64url"),
    expected = signature(expires, username, password);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Only paths on this site may be returned to after signing in. */
export function safeNext(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  const url = new URL(value, "http://internal.invalid");
  if (url.origin !== "http://internal.invalid" || url.pathname.startsWith("//"))
    return "/";
  return url.pathname + url.search;
}
