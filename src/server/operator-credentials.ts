import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Compares the whole Authorization header in constant time. Hashing first
 * gives both sides the same length, so neither the content nor the length of
 * the real credentials can be learned from response timing.
 */
export function credentialsMatch(
  header: string | null,
  username: string,
  password: string,
): boolean {
  const expected = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  return timingSafeEqual(digest(expected), digest(header ?? ""));
}
