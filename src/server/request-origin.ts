/**
 * Browsers attach the operator's stored sign-in to requests started by any
 * website, so a page on another site could otherwise trigger writes here.
 * Browsers label every such request; scripts and curl send no label and are
 * unaffected, because they cannot be driven by a visited page.
 */
const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

export function isCrossSiteWrite(request: Request): boolean {
  if (READ_ONLY.has(request.method)) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return true;
  }
  const own = [
    new URL(request.url).host,
    request.headers.get("host"),
    request.headers.get("x-forwarded-host"),
  ];
  return !own.includes(host);
}
