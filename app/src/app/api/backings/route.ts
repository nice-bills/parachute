import { installCache } from "@/lib/server/cache";
import { NextResponse, connection as dynamicRequest } from "next/server";
import { backings, backingView } from "@/lib/server/backings";

installCache();

// GET /api/backings              every free-floor offer, open ones first
// GET /api/backings?id=<address> one offer
// &wallet=<address>              also says whether that wallet already claimed
// &creator=<address>             only that creator's offers
export async function GET(req: Request) {
  await dynamicRequest();
  const p = new URL(req.url).searchParams;
  const wallet = p.get("wallet") ?? undefined;
  try {
    const id = p.get("id");
    if (id) {
      const b = await backingView(id, wallet);
      if (!b) return NextResponse.json({ error: "No free-floor offer at that address." }, { status: 404 });
      return NextResponse.json({ backing: b });
    }
    return NextResponse.json({ backings: await backings({ creator: p.get("creator") ?? undefined, wallet }) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
