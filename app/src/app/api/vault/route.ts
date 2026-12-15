import { NextResponse, connection as dynamicRequest } from "next/server";
import bs58 from "bs58";
import { connection, readConfig } from "@/lib/server/chain";
import { listLoans, readBook } from "@/lib/server/loans";
import { holderOf, listListings } from "@/lib/server/covers";
import { PROGRAM_ID, POLICY_DISC, INDEX_DISC, decodePolicy, decodeIndex, u128ToPrice, STATUS } from "@/lib/onchain";


const CACHE_TTL_MS = 15_000;
let cachedVault: { at: number; body: unknown } | null = null;
let inFlight: Promise<unknown> | null = null;

async function readVaultState() {
  const cfg = await readConfig();
  const vault = await connection.getTokenAccountBalance(cfg.vault);
  const [pol, idx, loans, book, listings] = await Promise.all([
    connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(POLICY_DISC()) } }] }),
    connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(INDEX_DISC()) } }] }),
    listLoans().catch(() => []),
    readBook().catch(() => null),
    listListings().catch(() => []),
  ]);
  const decoded = pol.map(({ pubkey, account }) => ({ pubkey, p: decodePolicy(account.data) }));
  // Covers made into tokens belong to whoever holds the token now.
  // One at a time: public devnet RPC turns away bursts. Only tokenized covers need a lookup.
  const holders: (Awaited<ReturnType<typeof holderOf>> | null)[] = [];
  for (const { pubkey, p } of decoded) {
    holders.push(await holderOf(pubkey, p.owner).catch(() => ({ tokenized: true, holder: p.owner, coverMint: p.owner })));
  }
  const policies = decoded
    .map(({ pubkey, p }, i) => {
      const h = holders[i];
      const listing = listings.find((l) => l.policy === pubkey.toBase58() && l.live && h && l.seller === h.holder.toBase58());
      return {
        address: pubkey.toBase58(),
        owner: (h?.holder ?? p.owner).toBase58(),
        tokenized: !!h?.tokenized,
        coverMint: h?.coverMint?.toBase58() ?? null,
        listing: listing ? { price: listing.price, seller: listing.seller, listedAt: listing.listedAt } : null,
        mint: p.coveredMint.toBase58(),
        cover: Number(p.cover) / 1e6,
        premium: Number(p.premium) / 1e6,
        maxPayout: Number(p.maxPayout) / 1e6,
        s0: u128ToPrice(p.s0),
        floor: u128ToPrice(p.floor),
        limit: u128ToPrice(p.limit),
        start: Number(p.start),
        expiry: Number(p.expiry),
        status: STATUS[p.status] ?? String(p.status),
        settlePrice: u128ToPrice(p.settlePrice),
        payout: Number(p.payout) / 1e6,
      };
    })
    .sort((a, b) => b.start - a.start);
  const index = idx.map(({ account }) => {
    const x = decodeIndex(account.data);
    return { mint: x.mint.toBase58(), price: u128ToPrice(x.price), ratesBps: x.ratesBps, pAnyBps: x.pAnyBps, updatedAt: Number(x.updatedAt) };
  });
  // What the vault is worth: the USDC it holds plus what it has lent out and is owed back.
  const cash = Number(vault.value.amount) / 1e6;
  const nav = cash + (book?.lent ?? 0);
  // The last 7 days: premiums on cover sold, payouts on cover that ended.
  const weekAgo = Date.now() / 1000 - 7 * 86_400;
  const week = {
    premiums: policies.filter((p) => p.start >= weekAgo).reduce((t, p) => t + p.premium, 0),
    payouts: policies.filter((p) => p.status === "Paid out" && p.expiry >= weekAgo).reduce((t, p) => t + p.payout, 0),
  };
  return {
    program: PROGRAM_ID.toBase58(),
    vault: cfg.vault.toBase58(),
    usdcMint: cfg.usdcMint.toBase58(),
    oracle: cfg.oracle.toBase58(),
    nav,
    cash,
    book,
    loans,
    reserved: Number(cfg.reserved) / 1e6,
    totalShares: Number(cfg.totalShares) / 1e6,
    sharePrice: Number(cfg.totalShares) ? nav / (Number(cfg.totalShares) / 1e6) : 1,
    maxUtilBps: cfg.maxUtilBps,
    policiesSold: Number(cfg.policiesSold),
    premiumsEarned: Number(cfg.premiumsEarned) / 1e6,
    claimsPaid: Number(cfg.claimsPaid) / 1e6,
    policies,
    listings,
    week,
    index,
  };
}

// Everything the vault and policy pages show, read straight from the chain.
export async function GET(req: Request) {
  await dynamicRequest();
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  try {
    if (!fresh && cachedVault && Date.now() - cachedVault.at < CACHE_TTL_MS) {
      return NextResponse.json(cachedVault.body);
    }
    if (fresh) {
      const body = await readVaultState();
      cachedVault = { at: Date.now(), body };
      return NextResponse.json(body);
    }
    if (!inFlight) {
      inFlight = readVaultState()
        .then((body) => {
          cachedVault = { at: Date.now(), body };
          return body;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return NextResponse.json(await inFlight);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
