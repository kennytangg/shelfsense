/** Sign in and out. A plain form post, so it works before any JavaScript loads. */
import { credentialsMatch } from "@/server/operator-credentials";
import {
  SESSION_COOKIE,
  SESSION_SECONDS,
  createSession,
  safeNext,
} from "@/server/operator-session";
import { isCrossSiteWrite } from "@/server/request-origin";

function redirect(
  request: Request,
  location: string,
  session: string,
  maxAge: number,
) {
  const https =
    new URL(request.url).protocol === "https:" ||
    request.headers.get("x-forwarded-proto") === "https";
  return new Response(null, {
    status: 303,
    headers: {
      // Relative, so it stays on whatever host and port the browser used.
      Location: location,
      "Cache-Control": "no-store",
      "Set-Cookie": `${SESSION_COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${https ? "; Secure" : ""}`,
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  if (isCrossSiteWrite(request))
    return new Response("This request came from another website.", {
      status: 403,
    });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return new Response("Invalid sign-in form.", { status: 400 });
  }
  if (form.get("intent") === "logout")
    return redirect(request, "/login", "", 0);
  const username = process.env.OPERATOR_USERNAME,
    password = process.env.OPERATOR_PASSWORD;
  if (!username || !password)
    return new Response("Staff sign-in is not configured.", { status: 503 });
  const next = safeNext(form.get("next"));
  const given = `Basic ${Buffer.from(`${form.get("username") ?? ""}:${form.get("password") ?? ""}`).toString("base64")}`;
  if (!credentialsMatch(given, username, password))
    return redirect(
      request,
      `/login?${new URLSearchParams({ error: "1", next })}`,
      "",
      0,
    );
  return redirect(
    request,
    next,
    createSession(username, password),
    SESSION_SECONDS,
  );
}
