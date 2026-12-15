import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { connection, sendAsOracle, usdcMint } from "./chain";
import { oracle, sign } from "./oracle";
import { coinByMint, rangePrices } from "../coingecko";
import { twap, settleWindowMs, Tenor } from "../pricing";
import { onchainAvailable, onchainSettlePrice } from "./anyToken";
import { holderOf } from "./covers";
import { PROGRAM_ID, decodePolicy, ed25519Ix, priceToU128, settleMessage, settlePolicyIx, u128ToPrice } from "../onchain";

// Settle an expired policy. The price is the time-weighted average of CoinGecko
// prices over the window before expiry, so one trade at the last minute can't move it.
// Anyone may ask for this; the oracle signs the price and pays the fee.
export async function settlePolicy(key: PublicKey) {
  const acc = await connection.getAccountInfo(key);
  if (!acc || !acc.owner.equals(PROGRAM_ID)) throw new Error("No such policy.");
  const p = decodePolicy(acc.data);
  if (p.status !== 0) throw new Error("This policy is already settled.");
  const expiryMs = Number(p.expiry) * 1000;
  if (Date.now() < expiryMs) throw new Error("This policy hasn't expired yet.");

  const ref = await coinByMint(p.coveredMint.toBase58());
  const tenor: Tenor = Math.max(1, Math.round(Number(p.expiry - p.start) / 86_400));
  const from = expiryMs - settleWindowMs(tenor);
  let avg: number | null;
  let points: number;
  let source: string;
  if (ref) {
    const pts = await rangePrices(ref.id, Math.floor(from / 1000) - 3600, Math.floor(expiryMs / 1000) + 60);
    avg = twap(pts, from, expiryMs);
    points = pts.filter((x) => x[0] >= from && x[0] <= expiryMs).length;
    source = ref.id;
  } else {
    // A token CoinGecko knows only onchain: the median of its deepest pools, hour by hour.
    if (!onchainAvailable()) throw new Error("This token settles on CoinGecko's onchain prices, which this server can't read.");
    const r = await onchainSettlePrice(p.coveredMint.toBase58(), from, expiryMs);
    avg = r.avg;
    points = r.points;
    source = `onchain:${r.pools} pools`;
  }
  if (avg === null) throw new Error("CoinGecko has no prices in the settlement window yet; try again shortly.");
  const price = priceToU128(avg);

  const msg = settleMessage(key, p.coveredMint, price, p.expiry);
  const mint = await usdcMint();
  // A cover made into a token pays whoever holds the token at the end.
  const h = await holderOf(key, p.owner, true);
  const ownerUsdc = getAssociatedTokenAddressSync(mint, h.holder, true);
  const sig = await sendAsOracle([
    createAssociatedTokenAccountIdempotentInstruction(oracle().publicKey, ownerUsdc, h.holder, mint),
    ed25519Ix(oracle().publicKey, msg, sign(msg)),
    settlePolicyIx(oracle().publicKey, key, ownerUsdc, price, h.holderAccount),
  ]);
  return {
    signature: sig,
    settlePrice: avg,
    floor: u128ToPrice(p.floor),
    points,
    coin: source,
  };
}
