// Tradable cover, read from the chain: who holds a cover token, and which are for sale.
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { connection } from "./chain";
import { PROGRAM_ID, LISTING_DISC, decodeListing, coverMintPda, coverAta, listingPda } from "../onchain";

export type Holding = { tokenized: boolean; holder: PublicKey; coverMint?: PublicKey; holderAccount?: PublicKey };

/** The fields of a token account this needs (the base layout is the same on Token-2022). */
export function readTokenAccount(d: Uint8Array) {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const pk = (o: number) => new PublicKey(d.slice(o, o + 32));
  return {
    mint: pk(0),
    owner: pk(32),
    amount: dv.getBigUint64(64, true),
    delegate: dv.getUint32(72, true) === 1 ? pk(76) : null,
    delegatedAmount: dv.getBigUint64(121, true),
  };
}

const HOLDER_CACHE_MAX = 500;
const HOLDER_CACHE_TTL_MS = 20_000;
const holderCache = new Map<string, { at: number; v: { holder: PublicKey; account: PublicKey } }>();

function cacheHolder(key: string, v: { holder: PublicKey; account: PublicKey }) {
  const now = Date.now();
  holderCache.delete(key);
  if (holderCache.size >= HOLDER_CACHE_MAX) {
    for (const [k, e] of holderCache) if (now - e.at >= HOLDER_CACHE_TTL_MS) holderCache.delete(k);
    while (holderCache.size >= HOLDER_CACHE_MAX) {
      const oldest = holderCache.keys().next().value;
      if (oldest === undefined) break;
      holderCache.delete(oldest);
    }
  }
  holderCache.set(key, { at: now, v });
}

/**
 * The wallet holding a cover token. Tries getTokenLargestAccounts first (single RPC call,
 * works across any Token-2022 transfer), verifying the returned token account directly, and
 * falls back to scanning recent signatures for the mint.
 */
async function findHolder(mint: PublicKey, fresh = false) {
  const mintKey = mint.toBase58();
  const hit = holderCache.get(mintKey);
  if (!fresh && hit && Date.now() - hit.at < HOLDER_CACHE_TTL_MS) return hit.v;

  try {
    const largest = await connection.getTokenLargestAccounts(mint, "confirmed");
    for (const entry of largest.value) {
      if (entry.amount !== "1") continue;
      const info = await connection.getAccountInfo(entry.address, "confirmed");
      if (!info || info.data.length < 165) continue;
      const t = readTokenAccount(info.data);
      if (t.amount !== 1n || !t.mint.equals(mint)) continue;
      const v = { holder: t.owner, account: entry.address };
      cacheHolder(mintKey, v);
      return v;
    }
  } catch {
    // Fall back to transaction history scan below.
  }

  const sigs = await connection.getSignaturesForAddress(mint, { limit: 15 }, "confirmed");
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    const bal = tx?.meta?.postTokenBalances?.find((b) => b.mint === mintKey && b.uiTokenAmount.amount === "1");
    if (!tx || !bal) continue;
    const account = tx.transaction.message.accountKeys[bal.accountIndex].pubkey;
    const info = await connection.getAccountInfo(account, "confirmed");
    if (!info || info.data.length < 165) continue;
    const t = readTokenAccount(info.data);
    if (t.amount !== 1n || !t.mint.equals(mint)) continue;
    const v = { holder: t.owner, account };
    cacheHolder(mintKey, v);
    return v;
  }
  throw new Error("Couldn't find who holds this cover token.");
}

/** Who owns a cover now: its buyer, or, once it is a token, whoever holds that token. */
export async function holderOf(policy: PublicKey, owner: PublicKey, fresh = false): Promise<Holding> {
  const mint = coverMintPda(policy);
  if (!owner.equals(mint)) return { tokenized: false, holder: owner };
  const h = await findHolder(mint, fresh);
  return { tokenized: true, holder: h.holder, coverMint: mint, holderAccount: h.account };
}

export type ListingView = {
  address: string;
  seller: string;
  policy: string;
  coverMint: string;
  price: number;
  listedAt: number;
  /** False when the seller no longer holds the token, or took back the listing's right to move it. */
  live: boolean;
};

/** Every cover token offered for sale, checked against the seller's wallet. */
export async function listListings(): Promise<ListingView[]> {
  const raw = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: bs58.encode(LISTING_DISC()) } }],
  });
  const ls = raw.map(({ pubkey, account }) => ({ pubkey, l: decodeListing(account.data) }));
  if (!ls.length) return [];
  const atas = ls.map(({ l }) => coverAta(l.coverMint, l.seller));
  const accs = await connection.getMultipleAccountsInfo(atas, "confirmed");
  return ls.map(({ pubkey, l }, i) => {
    const a = accs[i] ? readTokenAccount(accs[i]!.data) : null;
    const live = !!a && a.amount === 1n && !!a.delegate && a.delegate.equals(listingPda(l.coverMint, l.seller)) && a.delegatedAmount >= 1n;
    return {
      address: pubkey.toBase58(),
      seller: l.seller.toBase58(),
      policy: l.policy.toBase58(),
      coverMint: l.coverMint.toBase58(),
      price: Number(l.price) / 1e6,
      listedAt: Number(l.listedAt),
      live,
    };
  });
}
