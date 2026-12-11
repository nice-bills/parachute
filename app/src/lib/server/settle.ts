import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { connection, sendAsOracle, usdcMint } from "./chain";
import { oracle, sign } from "./oracle";
import { coinByMint, rangePrices } from "../coingecko";
import { twap, settleWindowMs, Tenor } from "../pricing";
import { decodePolicy, ed25519Ix, priceToU128, settleMessage, settlePolicyIx, u128ToPrice } from "../onchain";

// Settle an expired policy. The price is the time-weighted average of CoinGecko
// prices over the window before expiry, so one trade at the last minute can't move it.
// Anyone may ask for this; the oracle signs the price and pays the fee.
export async function settlePolicy(key: PublicKey) {
  const acc = await connection.getAccountInfo(key);
  if (!acc) throw new Error("No such policy.");
  const p = decodePolicy(acc.data);
  if (p.status !== 0) throw new Error("This policy is already settled.");
  const expiryMs = Number(p.expiry) * 1000;
  if (Date.now() < expiryMs) throw new Error("This policy hasn't expired yet.");

  const ref = await coinByMint(p.coveredMint.toBase58());
  if (!ref) throw new Error("CoinGecko no longer lists this token.");
  const tenor: Tenor = Math.max(1, Math.round(Number(p.expiry - p.start) / 86_400));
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
  return {
    signature: sig,
    settlePrice: avg,
    floor: u128ToPrice(p.floor),
    points: pts.filter((x) => x[0] >= from && x[0] <= expiryMs).length,
    coin: ref.id,
  };
}
