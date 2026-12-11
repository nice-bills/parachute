import { NextResponse, type NextRequest } from "next/server";

// Private preview lock. When SITE_PASSWORD is set, every page and API route
// needs the unlock cookie, except the Blink routes (X clients fetch them with
// no cookie) and the health check. Unset SITE_PASSWORD to open the site.
const OPEN = ["/unlock", "/api/unlock", "/api/health", "/actions.json", "/api/actions/"];

async function token(pw: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`parachute:${pw}`) as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function proxy(req: NextRequest) {
  const pw = process.env.SITE_PASSWORD?.trim();
  if (!pw) return NextResponse.next();
  const path = req.nextUrl.pathname;
  if (OPEN.some((p) => path === p || (p.endsWith("/") && path.startsWith(p)))) return NextResponse.next();
  if (req.cookies.get("pc_unlock")?.value === (await token(pw))) return NextResponse.next();
  if (path.startsWith("/api/")) return NextResponse.json({ error: "Locked" }, { status: 401 });
  const url = new URL("/unlock", req.url);
  url.searchParams.set("next", path + req.nextUrl.search);
  return NextResponse.redirect(url);
}

export { token as unlockToken };

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
