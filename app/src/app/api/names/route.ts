import { NextResponse, connection as dynamicRequest } from "next/server";
import { installCache } from "@/lib/server/cache";
import { coinByMint, tokensMulti } from "@/lib/coingecko";
import { onchainAvailable } from "@/lib/server/anyToken";

installCache();

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Token symbols for a list of mints: CoinGecko's contract lookup first, then its onchain token
// data for mints CoinGecko hasn't listed (cover bought on a token by its address).
export async function GET(req: Request) {
  await dynamicRequest();
  const mints = (new URL(req.url).searchParams.get("mints") ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter((m) => MINT_RE.test(m))
    .slice(0, 20);
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const m of mints) {
    try {
      const r = await coinByMint(m);
      if (r) out[m] = r.symbol.toUpperCase();
      else missing.push(m);
    } catch {
      missing.push(m);
    }
  }
  if (missing.length && onchainAvailable()) {
    try {
      for (const row of await tokensMulti(missing)) if (row.symbol) out[row.mint] = row.symbol.toUpperCase();
    } catch {
      /* leave them as addresses */
    }
  }
  return NextResponse.json(out);
}
