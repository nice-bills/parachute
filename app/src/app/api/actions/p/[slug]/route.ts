import { GET as coverGET, POST as coverPOST, OPTIONS as coverOPTIONS } from "../../cover/route";
import { parseSlug } from "@/lib/share";

// The Blink behind a short share link (/p/bonk): the same cover Blink, with the token
// and length taken from the path. actions.json points /p/* here.
type Ctx = { params: Promise<{ slug: string }> };

async function coverUrl(req: Request, ctx: Ctx) {
  const { token, days } = parseSlug((await ctx.params).slug);
  const u = new URL(req.url);
  const to = new URL("/api/actions/cover", u.origin);
  to.searchParams.set("token", token);
  to.searchParams.set("days", String(days));
  u.searchParams.forEach((v, k) => {
    if (k !== "token" && k !== "days") to.searchParams.set(k, v);
  });
  return to;
}

export async function GET(req: Request, ctx: Ctx) {
  return coverGET(new Request(await coverUrl(req, ctx), { headers: req.headers }));
}

export async function POST(req: Request, ctx: Ctx) {
  return coverPOST(new Request(await coverUrl(req, ctx), { method: "POST", headers: req.headers, body: await req.text() }));
}

export const OPTIONS = coverOPTIONS;
