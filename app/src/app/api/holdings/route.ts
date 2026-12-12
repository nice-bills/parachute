import { NextResponse } from "next/server";
import { getExplore } from "@/lib/server/exploreStore";
import { installCache } from "@/lib/server/cache";
import { onchainAvailable } from "@/lib/server/anyToken";
import { tokensMulti } from "@/lib/coingecko";

installCache();

type HoldingRow = { id: string; mint: string; symbol: string; name: string; image?: string; amount: number; usd: number; listed: boolean };

// What a wallet holds and what each token is worth, largest first. Tokens on the Explore list are
// priced from it; every other token is looked up in CoinGecko's onchain data, 30 mints a call.
export async function POST(req: Request) {
  try {
    const { held } = (await req.json()) as { held: { mint: string; amount: number }[] };
    const list = (Array.isArray(held) ? held.slice(0, 500) : []).filter(
      (h) => Number(h.amount) > 0 && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(h.mint)),
    );
    const rows = getExplore()?.rows ?? [];
    const byMint = new Map(rows.filter((r) => r.listed && r.mint).map((r) => [r.mint as string, r]));
    const out: HoldingRow[] = [];
    const rest: { mint: string; amount: number }[] = [];
    for (const h of list) {
      const r = byMint.get(h.mint);
      const amount = Number(h.amount);
      if (r) out.push({ id: r.id, mint: h.mint, symbol: r.symbol, name: r.name, image: r.image || undefined, amount, usd: amount * r.price, listed: true });
      else rest.push({ mint: h.mint, amount });
    }
    if (onchainAvailable() && rest.length) {
      // Wallets hold a long tail of dust; looking up the first 60 other tokens is plenty to find what's worth covering.
      const batch = rest.slice(0, 60);
      for (let i = 0; i < batch.length; i += 30) {
        const part = batch.slice(i, i + 30);
        const found = await tokensMulti(part.map((p) => p.mint)).catch(() => []);
        for (const t of found) {
          const h = part.find((p) => p.mint === t.mint);
          if (h) out.push({ id: t.mint, mint: t.mint, symbol: t.symbol, name: t.name, image: t.image, amount: h.amount, usd: h.amount * t.price, listed: false });
        }
      }
    }
    const holdings = out.filter((x) => x.usd >= 1).sort((a, b) => b.usd - a.usd);
    return NextResponse.json({ holdings, onchain: onchainAvailable() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
