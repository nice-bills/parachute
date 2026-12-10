import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { connection, sendAsOracle, usdcMint } from "@/lib/server/chain";
import { oracle, sign } from "@/lib/server/oracle";
import { installCache } from "@/lib/server/cache";
import { coinByMint, rangePrices } from "@/lib/coingecko";
import { twap, settleWindowMs, Tenor } from "@/lib/pricing";
import { decodePolicy, ed25519Ix, priceToU128, settleMessage, settlePolicyIx, u128ToPrice } from "@/lib/onchain";

export const runtime = "nodejs";
installCache();

// Settle an expired policy. The price is the time-weighted average of CoinGecko
// prices over the window before expiry, so one trade at the last minute can't move it.
// Anyone may call this; the oracle signs the price and pays the fee.
export async function POST(req: Request) {
  try {
    const { policy } = (await req.json()) as { policy: string };
    const key = new PublicKey(policy);
    const acc = await connection.getAccountInfo(key);
    if (!acc) throw new Error("No such policy.");
    const p = decodePolicy(acc.data);
    if (p.status !== 0) throw new Error("This policy is already settled.");
    const expiryMs = Number(p.expiry) * 1000;
    if (Date.now() < expiryMs) throw new Error("This policy hasn't expired yet.");

    const ref = await coinByMint(p.coveredMint.toBase58());
    if (!ref) throw new Error("CoinGecko no longer lists this token.");
    const tenor = (Number(p.expiry - p.start) >= 3 * 86_400 ? 7 : 1) as Tenor;
    const from = expiryMs - settleWindowMs(tenor);
    const pts = await rangePrices(ref.id, Math.floor(from / 1000) - 3600, Math.floor(expiryMs / 1000) + 60);
    const avg = twap(pts, from, expiryMs);
    if (avg === null) throw new Error("CoinGecko has no prices in the settlement window yet; try again shortly.");
    const price = priceToU128(avg);

    const msg = settleMessage(key, p.coveredMint, price, p.expiry);
    const mint = await usdcMint();
    const ownerUsdc = getAssociatedTokenAddressSync(mint, p.owner);
    const sig = await sendAsOracle([
      createAssociatedTokenAccountIdempotentInstruction(oracle().publicKey, ownerUsdc, p.owner, mint),
      ed25519Ix(oracle().publicKey, msg, sign(msg)),
      settlePolicyIx(oracle().publicKey, key, ownerUsdc, price),
    ]);
    return NextResponse.json({
      signature: sig,
      settlePrice: avg,
      floor: u128ToPrice(p.floor),
      points: pts.filter((x) => x[0] >= from && x[0] <= expiryMs).length,
      coin: ref.id,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
