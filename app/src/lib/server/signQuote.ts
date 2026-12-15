import { PublicKey } from "@solana/web3.js";
import { quotesFor } from "./market";
import { oracle, sign } from "./oracle";
import { priceToU128, quoteMessage, Quote, USDC_DECIMALS } from "../onchain";
import { walletStreak } from "./streak";
import { discounted } from "../streak";

export type QuoteRequest = { coin: string; tenor: number; floorPct?: number; layer?: number; coverUsd: number; buyer: string };

// Price a policy on the server from fresh CoinGecko data and sign it. The caller
// chooses only the token, length, floor and cover; every number in the quote is ours.
// `layer` (0, 1, 2 for the 10%, 20%, 30% floors) is still accepted from Blinks.
export async function signQuote(body: QuoteRequest) {
  const buyer = new PublicKey(body.buyer);
  const coverUsd = Number(body.coverUsd);
  if (!Number.isFinite(coverUsd) || !(coverUsd >= 1 && coverUsd <= 100_000)) throw new Error("Cover must be between $1 and $100,000.");
  const t = await quotesFor(body.coin, { freshSpot: true });
  const floorPct = body.floorPct !== undefined ? Number(body.floorPct) : [10, 20, 30][Number(body.layer)];
  const q = t.grid.find((x) => x.tenor === Number(body.tenor) && x.floorPct === floorPct);
  if (!q) throw new Error("Pick a length and a floor that Parachute offers.");
  if (!q.ok) throw new Error(q.reason ?? "No cover for this token.");
  if (q.maxCoverUsd !== null && coverUsd > q.maxCoverUsd)
    throw new Error(`Cover for ${t.coin.symbol} is capped at $${Math.floor(q.maxCoverUsd).toLocaleString()}, set by its trading volume.`);
  if (!t.coin.mint) throw new Error(`${t.coin.name} has no Solana mint on CoinGecko.`);
  if (!(t.coin.price > 0)) throw new Error(`No live price for ${t.coin.symbol} right now.`);

  const s0 = priceToU128(t.coin.price);
  const cover = BigInt(Math.round(coverUsd * 10 ** USDC_DECIMALS));
  // No-claim discount, read from the buyer's own policies on chain (stamp `now` after settling
  // any expired covers so settling doesn't eat into the 90-second signing window).
  const streak = await walletStreak(buyer, { settle: true }).catch(() => null);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const premiumUsd = discounted(q.rate, coverUsd, streak);
  const premium = BigInt(Math.max(1, Math.round(premiumUsd * 10 ** USDC_DECIMALS)));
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
  return { quote, message: msg, signature: sign(msg), oracle: oracle().publicKey, coin: t.coin, q, streak };
}
