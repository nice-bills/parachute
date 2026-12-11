import { NextResponse } from "next/server";
import { getExplore } from "@/lib/server/exploreStore";

// Which of a wallet's tokens Parachute lists, and what each is worth, largest first.
// Only tokens on the Explore list count, so every suggestion can actually be covered.
export async function POST(req: Request) {
  try {
    const { held } = (await req.json()) as { held: { mint: string; amount: number }[] };
    const rows = getExplore()?.rows ?? [];
    const byMint = new Map(rows.filter((r) => r.listed && r.mint).map((r) => [r.mint as string, r]));
    const holdings = (Array.isArray(held) ? held.slice(0, 500) : [])
      .map((h) => {
        const r = byMint.get(String(h.mint));
        const amount = Number(h.amount);
        return r && amount > 0 ? { id: r.id, symbol: r.symbol, amount, usd: amount * r.price } : null;
      })
      .filter((x): x is { id: string; symbol: string; amount: number; usd: number } => !!x && x.usd >= 1)
      .sort((a, b) => b.usd - a.usd);
    return NextResponse.json({ holdings });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
