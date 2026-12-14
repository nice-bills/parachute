import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { connection } from "./chain";
import { signQuote } from "./signQuote";
import { coinByMint } from "../coingecko";
import { layerFor } from "../pricing";
import { PROGRAM_ID, BACKING_DISC, decodeBacking, backingEscrowPda, backedClaimPda, Backing } from "../onchain";

// Creator-backed floors: a token's creator puts test USDC aside, and each wallet can claim
// one free floor on that token while the offer is open. Read straight from Solana.

export type BackingView = {
  address: string; creator: string; mint: string; symbol: string | null;
  cover: number; floorPct: number; tenorDays: number; maxPremium: number;
  /** what is still set aside, in USDC */
  left: number; budget: number; spent: number; claims: number;
  /** about how many more wallets can claim, at the highest price the creator allowed */
  claimsLeft: number;
  /** most each buyer can get back, the same sum the buy page shows */
  upTo: number;
  endsAt: number; open: boolean;
  claimedByYou?: boolean;
};

function view(key: PublicKey, b: Backing, left: number, symbol: string | null): BackingView {
  const floorPct = Math.round((10_000 - b.floorBps) / 100);
  const l = layerFor(floorPct);
  const cover = Number(b.coverPerWallet) / 1e6;
  const endsAt = Number(b.endsAt);
  return {
    address: key.toBase58(), creator: b.creator.toBase58(), mint: b.coveredMint.toBase58(), symbol,
    cover, floorPct, tenorDays: Math.round(Number(b.tenorSecs) / 86_400), maxPremium: Number(b.maxPremium) / 1e6,
    left: left / 1e6, budget: Number(b.budget) / 1e6, spent: Number(b.spent) / 1e6, claims: b.claims,
    claimsLeft: Math.floor(left / Number(b.maxPremium)),
    upTo: Math.round(cover * (l.limitDrop - l.floorDrop) * 100) / 100,
    endsAt, open: endsAt > Date.now() / 1000 && left > 0,
  };
}

async function symbolOf(mint: string) {
  try {
    return (await coinByMint(mint))?.symbol.toUpperCase() ?? null;
  } catch {
    return null;
  }
}

async function escrowLeft(key: PublicKey) {
  const bal = await connection.getTokenAccountBalance(backingEscrowPda(key)).catch(() => null);
  return bal ? Number(bal.value.amount) : 0;
}

export async function readBacking(address: string) {
  const key = new PublicKey(address);
  const acc = await connection.getAccountInfo(key);
  if (!acc || !acc.owner.equals(PROGRAM_ID)) return null;
  const b = decodeBacking(acc.data);
  return { key, b, left: await escrowLeft(key) };
}

export async function backingView(address: string, wallet?: string) {
  const r = await readBacking(address);
  if (!r) return null;
  const v = view(r.key, r.b, r.left, await symbolOf(r.b.coveredMint.toBase58()));
  if (wallet) v.claimedByYou = await hasClaimed(r.key, new PublicKey(wallet));
  return v;
}

async function hasClaimed(backing: PublicKey, wallet: PublicKey) {
  return !!(await connection.getAccountInfo(backedClaimPda(backing, wallet)));
}

/** Every backing on the program, open ones first; `creator` narrows it to one wallet's. */
export async function backings(opts: { creator?: string; wallet?: string } = {}) {
  const filters = [{ memcmp: { offset: 0, bytes: bs58.encode(BACKING_DISC()) } }];
  if (opts.creator) filters.push({ memcmp: { offset: 8, bytes: new PublicKey(opts.creator).toBase58() } });
  const accs = await connection.getProgramAccounts(PROGRAM_ID, { filters });
  const out = await Promise.all(
    accs.map(async ({ pubkey, account }) => {
      const b = decodeBacking(account.data);
      const v = view(pubkey, b, await escrowLeft(pubkey), await symbolOf(b.coveredMint.toBase58()));
      if (opts.wallet) v.claimedByYou = await hasClaimed(pubkey, new PublicKey(opts.wallet));
      return v;
    }),
  );
  return out.sort((a, b) => Number(b.open) - Number(a.open) || b.endsAt - a.endsAt);
}

/** Price and sign a free floor for one wallet, on exactly the backing's terms. */
export async function signBackedQuote(address: string, buyer: string) {
  const r = await readBacking(address);
  if (!r) throw new Error("This free-floor offer doesn't exist.");
  const { key, b, left } = r;
  if (Number(b.endsAt) <= Date.now() / 1000) throw new Error("This free-floor offer has ended.");
  if (await hasClaimed(key, new PublicKey(buyer))) throw new Error("This wallet already has its free floor from this offer.");
  const mint = b.coveredMint.toBase58();
  const coin = (await coinByMint(mint).catch(() => null))?.id ?? mint;
  const s = await signQuote({
    coin,
    tenor: Math.round(Number(b.tenorSecs) / 86_400),
    floorPct: Math.round((10_000 - b.floorBps) / 100),
    coverUsd: Number(b.coverPerWallet) / 1e6,
    buyer,
  });
  if (s.quote.premium > b.maxPremium)
    throw new Error("The token's price has moved, so a floor now costs more than this offer allows. The creator can start a new offer.");
  if (BigInt(left) < s.quote.premium) throw new Error("This free-floor offer has no money left.");
  return s;
}
