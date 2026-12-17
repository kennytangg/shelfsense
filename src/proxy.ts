import { NextRequest, NextResponse } from "next/server";
import { credentialsMatch } from "./server/operator-credentials";
const notConfigured = () =>
  process.env.VERCEL
    ? "Operator access is not configured."
    : "Staff sign-in is not configured. Start ShelfSense with `npm run dev` or `npm start`, or set OPERATOR_USERNAME and OPERATOR_PASSWORD.";
/** Staff-only access, hosted and local. Fails closed when no credentials are configured. */
export function proxy(request: NextRequest) {
  const username = process.env.OPERATOR_USERNAME,
    password = process.env.OPERATOR_PASSWORD;
  if (!username || !password)
    return new NextResponse(notConfigured(), { status: 503 });
  if (
    !credentialsMatch(request.headers.get("authorization"), username, password)
  )
    return new NextResponse("Operator sign-in required.", {
      status: 401,
      headers: {
        "WWW-Authenticate": 'Basic realm="ShelfSense", charset="UTF-8"',
      },
    });
  return NextResponse.next();
}
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
