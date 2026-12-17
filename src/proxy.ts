import { NextRequest, NextResponse } from "next/server";
import { credentialsMatch } from "./server/operator-credentials";
import { SESSION_COOKIE, sessionValid } from "./server/operator-session";
const notConfigured = () =>
  process.env.VERCEL
    ? "Operator access is not configured."
    : "Staff sign-in is not configured. Start ShelfSense with `npm run dev` or `npm start`, or set OPERATOR_USERNAME and OPERATOR_PASSWORD.";
/** The login page and the endpoint its form posts to. */
const PUBLIC_PATHS = new Set(["/login", "/api/session"]);
function refuse(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const page =
    ["GET", "HEAD"].includes(request.method) &&
    !/^\/(api|media)(\/|$)/.test(pathname);
  // No WWW-Authenticate header: that is what makes browsers show their own prompt.
  if (!page)
    return new NextResponse("Operator sign-in required.", { status: 401 });
  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}
/**
 * Staff-only access, hosted and local: a session cookie from the login page, or
 * Basic credentials for scripts. Fails closed when no credentials are configured.
 */
export function proxy(request: NextRequest) {
  const username = process.env.OPERATOR_USERNAME,
    password = process.env.OPERATOR_PASSWORD;
  if (!username || !password)
    return new NextResponse(notConfigured(), { status: 503 });
  if (
    PUBLIC_PATHS.has(request.nextUrl.pathname) ||
    sessionValid(
      request.cookies.get(SESSION_COOKIE)?.value,
      username,
      password,
    ) ||
    credentialsMatch(request.headers.get("authorization"), username, password)
  )
    return NextResponse.next();
  return refuse(request);
}
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
