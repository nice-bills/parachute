import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { quotesFor } from "@/lib/server/market";
import { oracle, sign } from "@/lib/server/oracle";
import { priceToU128, quoteMessage, Quote, USDC_DECIMALS } from "@/lib/onchain";

export const runtime = "nodejs";

// Price a policy on the server from fresh CoinGecko data and sign it. The client
// chooses only the token, tenor, layer and cover; every number in the quote is ours.
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { coin: string; tenor: 1 | 7; layer: number; coverUsd: number; buyer: string };
    const buyer = new PublicKey(body.buyer);
    const coverUsd = Number(body.coverUsd);
    if (!(coverUsd >= 1 && coverUsd <= 100_000)) throw new Error("Cover must be between $1 and $100,000.");
    const t = await quotesFor(body.coin);
    const q = t.quotes.find((x) => x.tenor === Number(body.tenor) && x.layer === Number(body.layer));
    if (!q) throw new Error("Unknown tenor or layer.");
    if (!q.ok) throw new Error(q.reason ?? "No cover for this token.");
    if (q.maxCoverUsd !== null && coverUsd > q.maxCoverUsd)
      throw new Error(
        `Cover for ${t.coin.symbol} is capped at $${Math.floor(q.maxCoverUsd).toLocaleString()}, set by its trading volume.`,
      );
    if (!t.coin.mint) throw new Error(`${t.coin.name} has no Solana mint on CoinGecko.`);

    const now = BigInt(Math.floor(Date.now() / 1000));
    const s0 = priceToU128(t.coin.price);
    const cover = BigInt(Math.round(coverUsd * 10 ** USDC_DECIMALS));
    const premium = BigInt(Math.max(1, Math.round(Number(cover) * q.rate)));
    const id = new BigUint64Array(1);
    crypto.getRandomValues(id);
    const quote: Quote = {
      policyId: id[0],
      buyer,
      coveredMint: new PublicKey(t.coin.mint),
      cover,
      premium,
      s0,
      floor: (s0 * BigInt(Math.round((1 - q.floorDrop) * 10_000))) / 10_000n,
      limit: (s0 * BigInt(Math.round((1 - q.limitDrop) * 10_000))) / 10_000n,
      start: now,
      expiry: now + BigInt(q.tenor * 86_400),
      validUntil: now + 90n,
    };
    const msg = quoteMessage(quote);
    const sig = sign(msg);
    const str = Object.fromEntries(Object.entries(quote).map(([k, v]) => [k, v.toString()]));
    return NextResponse.json({
      quote: str,
      message: Buffer.from(msg).toString("base64"),
      signature: Buffer.from(sig).toString("base64"),
      oracle: oracle().publicKey.toBase58(),
      coin: t.coin,
      pricing: { rate: q.rate, pAny: q.pAny, pFull: q.pFull, z: q.z, expPayout: q.expPayout, textbook: q.textbook.expPayout },
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
