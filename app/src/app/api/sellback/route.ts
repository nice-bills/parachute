import { NextResponse, connection as dynamicRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/server/chain";
import { oracle, sign } from "@/lib/server/oracle";
import { installCache } from "@/lib/server/cache";
import { quotesFor } from "@/lib/server/market";
import { dailyFromHourly } from "@/lib/server/anyToken";
import { PROGRAM_ID, decodePolicy, saleMessage, priceToU128, u128ToPrice } from "@/lib/onchain";
import { sellBackPrice } from "@/lib/pricing";
import { holderOf } from "@/lib/server/covers";

installCache();

// A signed price to sell an open policy back to the vault. The oracle values the cover from
// CoinGecko's price now and the token's own volatility; the program checks the signature, that
// the owner is the one selling, and that it never pays more than the policy could.
export async function POST(req: Request) {
  await dynamicRequest();
  try {
    const { policy } = (await req.json()) as { policy: string };
    const key = new PublicKey(policy);
    const acc = await connection.getAccountInfo(key, "confirmed");
    if (!acc || !acc.owner.equals(PROGRAM_ID)) throw new Error("No such policy.");
    const p = decodePolicy(acc.data);
    if (p.status !== 0) throw new Error("This cover has already ended.");
    const t = await quotesFor(p.coveredMint.toBase58(), { facts: false, freshSpot: true });
    const history = t.young ? dailyFromHourly(t.history) : t.history;
    const now = Math.floor(Date.now() / 1000);
    const r = sellBackPrice({
      cover: Number(p.cover) / 1e6,
      premium: Number(p.premium) / 1e6,
      s0: u128ToPrice(p.s0),
      floor: u128ToPrice(p.floor),
      limit: u128ToPrice(p.limit),
      start: Number(p.start),
      expiry: Number(p.expiry),
      now,
      spot: t.coin.price,
      history,
    });
    if (!r.ok) throw new Error(r.reason);
    const price = BigInt(Math.round(r.offer * 1e6));
    const spot = priceToU128(t.coin.price);
    const validUntil = BigInt(now + 90);
    const msg = saleMessage(key, p.owner, price, spot, validUntil);
    // For a cover made into a token, the seller is whoever holds the token.
    const h = await holderOf(key, p.owner, true);
    return NextResponse.json({
      sale: {
        policy: key.toBase58(),
        owner: h.holder.toBase58(),
        holderAccount: h.holderAccount?.toBase58(),
        price: price.toString(),
        spot: spot.toString(),
        validUntil: validUntil.toString(),
        message: Buffer.from(msg).toString("base64"),
        signature: Buffer.from(sign(msg)).toString("base64"),
        oracle: oracle().publicKey.toBase58(),
      },
      offer: r.offer,
      value: r.value,
      premium: Number(p.premium) / 1e6,
      spot: t.coin.price,
      s0: u128ToPrice(p.s0),
      vol: r.vol,
      daysLeft: r.daysLeft,
      capped: r.capped,
      symbol: t.coin.symbol.toUpperCase(),
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
