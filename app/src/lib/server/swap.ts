import { ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, createMintToInstruction, getMint,
} from "@solana/spl-token";
import { connection, usdcMint } from "./chain";
import { oracle } from "./oracle";
import { signQuote } from "./signQuote";
import { tokenFor } from "./loans";
import { coinDetail } from "../coingecko";
import { buyPolicyIx, ed25519Ix, policyPda, u128ToPrice } from "../onchain";
import { SWAP_LUT } from "../swapLut";
import { TestToken } from "../testTokens";

// Buy a token with a floor built in: one transaction swaps USDC into the token and buys
// Parachute cover on it, so the wallet asks once.
//
// The price is Jupiter's best route on Solana mainnet for the real token, read the moment you
// ask (CoinGecko's price if Jupiter can't be reached). Devnet has no real markets for these
// tokens, so on devnet the swap fills from Parachute's test pool at that price, in test tokens.

const MAINNET_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export type SwapPrice = {
  source: "jupiter" | "coingecko";
  outTokens: number;
  outBase: bigint;
  price: number;
  route: string[];
  priceImpactPct: number | null;
};

/** What `usd` of USDC buys of the real token, on mainnet. */
export async function swapPrice(t: TestToken, realMint: string, usd: number): Promise<SwapPrice> {
  const amount = Math.round(usd * 1e6);
  try {
    const u = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${MAINNET_USDC}&outputMint=${realMint}&amount=${amount}&slippageBps=50&restrictIntermediateTokens=true`;
    const r = await fetch(u, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(`Jupiter ${r.status}`);
    const q = (await r.json()) as { outAmount: string; priceImpactPct?: string; routePlan?: { swapInfo?: { label?: string } }[] };
    const outBase = BigInt(q.outAmount);
    const outTokens = Number(outBase) / 10 ** t.decimals;
    if (!(outTokens > 0)) throw new Error("Jupiter returned nothing");
    return {
      source: "jupiter",
      outTokens,
      outBase,
      price: usd / outTokens,
      route: [...new Set((q.routePlan ?? []).map((s) => s.swapInfo?.label).filter((x): x is string => !!x))],
      priceImpactPct: q.priceImpactPct ? Number(q.priceImpactPct) * 100 : null,
    };
  } catch {
    const price = (await coinDetail(t.coingeckoId)).price;
    const outTokens = usd / price;
    return { source: "coingecko", outTokens, outBase: BigInt(Math.floor(outTokens * 10 ** t.decimals)), price, route: [], priceImpactPct: null };
  }
}

export async function previewSwap(sym: string, usd: number) {
  const t = tokenFor(sym);
  const real = (await coinDetail(t.coingeckoId)).mint;
  if (!real) throw new Error(`${t.symbol} has no Solana mint on CoinGecko.`);
  const p = await swapPrice(t, real, usd);
  return { token: t, realMint: real, ...p, outBase: p.outBase.toString() };
}

/** Build the one transaction: swap leg signed by the pool, cover quote signed by the price signer.
 *  The buyer signs last, in their wallet. */
export async function buildSwapWithFloor(body: { token: string; usd: number; floorPct: number; tenor: number; buyer: string }) {
  const t = tokenFor(body.token);
  const usd = Number(body.usd);
  if (!(usd >= 5 && usd <= 5000)) throw new Error("Swap between $5 and $5,000 on devnet.");
  const buyer = new PublicKey(body.buyer);
  const sq = await signQuote({ coin: t.coingeckoId, tenor: Number(body.tenor), floorPct: Number(body.floorPct), coverUsd: usd, buyer: body.buyer });
  if (!sq.coin.mint) throw new Error(`${t.symbol} has no Solana mint on CoinGecko.`);
  const p = await swapPrice(t, sq.coin.mint, usd);

  const me = oracle().publicKey;
  const usdc = await usdcMint();
  const testMint = new PublicKey(t.mint);
  const buyerUsdc = getAssociatedTokenAddressSync(usdc, buyer);
  const buyerToken = getAssociatedTokenAddressSync(testMint, buyer);
  const poolUsdc = getAssociatedTokenAddressSync(usdc, me);
  const isMinter = (await getMint(connection, testMint)).mintAuthority?.equals(me);
  const ixs = [
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }),
    createAssociatedTokenAccountIdempotentInstruction(buyer, buyerToken, buyer, testMint),
    createAssociatedTokenAccountIdempotentInstruction(buyer, poolUsdc, me, usdc),
    // The swap: the buyer's USDC to the pool, the pool's tokens to the buyer, at the price above.
    createTransferInstruction(buyerUsdc, poolUsdc, buyer, BigInt(Math.round(usd * 1e6))),
    isMinter
      ? createMintToInstruction(testMint, buyerToken, me, p.outBase)
      : createTransferInstruction(getAssociatedTokenAddressSync(testMint, me), buyerToken, me, p.outBase),
    // The floor: Parachute's signed quote, checked by the program, then the cover itself.
    ed25519Ix(me, sq.message, sq.signature),
    buyPolicyIx(sq.quote, buyerUsdc),
  ];
  const lut = (await connection.getAddressLookupTable(new PublicKey(SWAP_LUT))).value;
  if (!lut) throw new Error("The swap lookup table is missing on this cluster.");
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({ payerKey: buyer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message([lut]);
  const tx = new VersionedTransaction(msg);
  tx.sign([oracle()]);
  const premium = Number(sq.quote.premium) / 1e6;
  return {
    transaction: Buffer.from(tx.serialize()).toString("base64"),
    lastValidBlockHeight,
    policy: policyPda(sq.quote.policyId).toBase58(),
    symbol: t.symbol,
    usd,
    premium,
    total: usd + premium,
    tokens: p.outTokens,
    price: p.price,
    source: p.source,
    route: p.route,
    priceImpactPct: p.priceImpactPct,
    floorPct: sq.q.floorPct,
    tenor: sq.q.tenor,
    floorPrice: u128ToPrice(sq.quote.floor),
    maxBack: usd * (sq.q.limitDrop - sq.q.floorDrop),
    size: tx.serialize().length,
  };
}
