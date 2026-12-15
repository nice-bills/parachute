import { NextResponse, connection as dynamicRequest } from "next/server";
import { installCache } from "@/lib/server/cache";
import { quotesFor } from "@/lib/server/market";
import { buildSwapWithFloor, previewSwap } from "@/lib/server/swap";
import { tokenFor } from "@/lib/server/loans";

installCache();

// GET ?token=BONK&usd=100: what the swap gets you and what each floor costs.
export async function GET(req: Request) {
  await dynamicRequest();
  try {
    const u = new URL(req.url);
    const usd = Number(u.searchParams.get("usd") ?? 100);
    if (!Number.isFinite(usd) || usd <= 0 || usd > 1_000_000) throw new Error("Enter a valid dollar amount.");
    const t = tokenFor(u.searchParams.get("token") ?? "BONK");
    const [swap, q] = await Promise.all([previewSwap(t.symbol, usd), quotesFor(t.coingeckoId, { facts: false })]);
    const floors = q.grid
      .filter((g) => [10, 20, 30].includes(g.floorPct) && [7, 30].includes(g.tenor))
      .map((g) => ({ floorPct: g.floorPct, tenor: g.tenor, ok: g.ok, reason: g.reason ?? null, rate: g.rate, cost: g.rate * usd, back: usd * (g.limitDrop - g.floorDrop), maxCoverUsd: g.maxCoverUsd }));
    return NextResponse.json({ swap, floors, coinPrice: q.coin.price, image: q.coin.image, history: q.history.slice(-90), at: q.at });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

// POST: the one transaction, swap and cover, signed by the pool and the price signer. Good for
// 90 seconds; the buyer's wallet adds the last signature.
export async function POST(req: Request) {
  try {
    return NextResponse.json(await buildSwapWithFloor(await req.json()));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
