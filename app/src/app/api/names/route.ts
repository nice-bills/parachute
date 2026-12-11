import { NextResponse, connection as dynamicRequest } from "next/server";
import { installCache } from "@/lib/server/cache";
import { coinByMint } from "@/lib/coingecko";

installCache();

// Token symbols for a list of mints, from CoinGecko's contract lookup.
export async function GET(req: Request) {
  await dynamicRequest();
  const mints = (new URL(req.url).searchParams.get("mints") ?? "").split(",").filter(Boolean).slice(0, 20);
  const out: Record<string, string> = {};
  for (const m of mints) {
    try {
      const r = await coinByMint(m);
      if (r) out[m] = r.symbol.toUpperCase();
    } catch {
      /* leave it as an address */
    }
  }
  return NextResponse.json(out);
}
