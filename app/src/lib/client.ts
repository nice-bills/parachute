"use client";
// Browser-side helpers: build Parachute transactions for the connected wallet.
import { Connection, PublicKey, Transaction, TransactionInstruction, ComputeBudgetProgram, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createRevokeInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { buyPolicyIx, depositIx, withdrawIx, ed25519Ix, sellBackIx, Quote, openLoanIx, repayLoanIx, LoanQuote, tokenizePolicyIx, listCoverIx, buyCoverIx, cancelListingIx, coverMintPda, coverAta, createPlanIx, renewPlanIx, stopPlanIx, planPda, createBackingIx, claimBackedCoverIx, closeBackingIx, backingPda } from "./onchain";

export type SendFn = (tx: Transaction, c: Connection) => Promise<string>;

export async function confirm(c: Connection, sig: string, timeoutMs = 60_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw new Error(`Transaction failed: ${JSON.stringify(st.err)}`);
    if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return sig;
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error("Timed out waiting for confirmation");
}

/** What a wallet holds on devnet: SOL for fees and Parachute's test USDC. */
export async function walletFunds(c: Connection, owner: PublicKey, usdcMint: PublicKey) {
  const ata = getAssociatedTokenAddressSync(usdcMint, owner);
  const [lamports, usdc] = await Promise.all([
    c.getBalance(owner, "confirmed"),
    c.getTokenAccountBalance(ata, "confirmed").then((r) => Number(r.value.amount) / 1e6, () => 0),
  ]);
  return { sol: lamports / 1e9, usdc };
}

/** Turn a failed simulation or send into a sentence a person can act on. Nothing was spent in any of these. */
export function explainFailure(logs: string[] | null | undefined, err: unknown): string {
  const all = (logs ?? []).join("\n");
  const e = typeof err === "string" ? err : JSON.stringify(err ?? "");
  const t = e + "\n" + all;
  const again = "Nothing was spent. Please try again.";
  if (/BlockhashNotFound|blockhash not found|block height exceeded|TransactionExpired/i.test(t))
    return `It took a little too long to approve in the wallet, so Solana let it lapse. ${again}`;
  if (/InsufficientFundsForRent/i.test(t)) return "This wallet needs a little more devnet SOL to open the cover. Tap More, then Get test USDC, which adds SOL too.";
  if (/InvalidAccountForFee|AccountNotFound|InsufficientFundsForFee|insufficient lamports/i.test(t)) return "This wallet has no devnet SOL to pay the fee. Tap More, then Get test USDC, which adds SOL too.";
  if (/AccountNotInitialized|expected this account to be already initialized|InvalidAccountData|could not find account/i.test(all))
    return "This wallet has no test USDC yet. Tap More, then Get test USDC.";
  if (/already been processed/i.test(t)) return "That one already went through.";
  if (/already in use/i.test(all) && /backed|BackedClaim|claim/i.test(all)) return "This wallet already has its free floor from this offer. Nothing was spent.";
  const anchor = all.match(/Error Message: ([^.\n]+)/)?.[1];
  if (anchor) {
    if (/expired/i.test(anchor)) return `The price was only held for a short time and ran out while you approved. ${again}`;
    if (/reserve this much/i.test(anchor)) return "The vault can't take on that much cover right now. Try a smaller amount.";
    if (/offer has ended/i.test(anchor)) return "This free-floor offer has ended. Nothing was spent.";
    if (/offer has no money left/i.test(anchor)) return "This free-floor offer has run out of money. Nothing was spent.";
    if (/offer is still open/i.test(anchor)) return "This offer is still open. You can take back what's left once it ends.";
    return `Solana turned it down: ${anchor}.`;
  }
  if (/insufficient funds/i.test(all)) return "This wallet doesn't have enough test USDC for this. Tap More, then Get test USDC.";
  if (/exceeded CUs|computational budget exceeded/i.test(all)) return `Solana ran out of room to process it. ${again}`;
  if (/429|Too Many Requests/i.test(e)) return `The devnet network is busy right now. ${again}`;
  // Anything else: say what the network said, briefly, so it can be reported.
  const why = all.match(/(?:Program log: |Error: |failed: )([^\n]{4,120})/)?.[1] ?? e.replace(/^"|"$/g, "").split("\\n")[0].slice(0, 120);
  return `Solana turned it down${why ? ` (${why.replace(/[{}"]/g, "").trim()})` : ""}. Nothing was spent.`;
}

export async function sendWith(c: Connection, payer: PublicKey, send: SendFn, ixs: TransactionInstruction[]) {
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }),
    ...ixs,
  );
  // Try it on devnet first, so a problem shows here in plain words instead of as a
  // "failed to simulate" warning inside the wallet.
  const sim = await c
    .simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, commitment: "confirmed" })
    .catch(() => null);
  if (sim?.value.err) throw new Error(explainFailure(sim.value.logs, sim.value.err));
  const sig = await send(tx, c);
  return confirm(c, sig);
}

export type SignedQuote = {
  quote: Record<string, string>;
  message: string;
  signature: string;
  oracle: string;
};

export function parseQuote(s: SignedQuote): Quote {
  const q = s.quote;
  return {
    policyId: BigInt(q.policyId), buyer: new PublicKey(q.buyer), coveredMint: new PublicKey(q.coveredMint),
    cover: BigInt(q.cover), premium: BigInt(q.premium), s0: BigInt(q.s0), floor: BigInt(q.floor), limit: BigInt(q.limit),
    start: BigInt(q.start), expiry: BigInt(q.expiry), validUntil: BigInt(q.validUntil),
  };
}

const b64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

export function buyIxs(s: SignedQuote, usdcMint: PublicKey): TransactionInstruction[] {
  const q = parseQuote(s);
  const ata = getAssociatedTokenAddressSync(usdcMint, q.buyer);
  return [ed25519Ix(new PublicKey(s.oracle), b64(s.message), b64(s.signature)), buyPolicyIx(q, ata)];
}

/** Start a cover that renews itself: put the budget in the plan, then buy the first cover from it. */
export function planIxs(s: SignedQuote, usdcMint: PublicKey, t: { floorPct: number; tenorDays: number; maxPremium: bigint; budget: bigint }) {
  const q = parseQuote(s);
  const id = new BigUint64Array(1);
  crypto.getRandomValues(id);
  const planId = id[0];
  const plan = planPda(q.buyer, planId);
  const ata = getAssociatedTokenAddressSync(usdcMint, q.buyer);
  return {
    plan,
    ixs: [
      createPlanIx(q.buyer, { planId, coveredMint: q.coveredMint, cover: q.cover, floorBps: 10_000 - t.floorPct * 100, tenorDays: t.tenorDays, maxPremium: t.maxPremium, budget: t.budget }, usdcMint, ata),
      ed25519Ix(new PublicKey(s.oracle), b64(s.message), b64(s.signature)),
      renewPlanIx(q.buyer, plan, q),
    ],
  };
}

/** Stop a plan: what is left of its budget comes back. */
export function stopPlanIxs(owner: PublicKey, plan: PublicKey, usdcMint: PublicKey) {
  const ata = getAssociatedTokenAddressSync(usdcMint, owner);
  return [createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, usdcMint), stopPlanIx(owner, plan, ata)];
}

export type SignedSale = {
  policy: string;
  owner: string;
  price: string;
  spot: string;
  validUntil: string;
  message: string;
  signature: string;
  oracle: string;
  holderAccount?: string;
};

export function sellBackIxs(s: SignedSale, usdcMint: PublicKey): TransactionInstruction[] {
  const owner = new PublicKey(s.owner);
  const ata = getAssociatedTokenAddressSync(usdcMint, owner);
  return [
    createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, usdcMint),
    ed25519Ix(new PublicKey(s.oracle), b64(s.message), b64(s.signature)),
    sellBackIx(owner, new PublicKey(s.policy), ata, BigInt(s.price), BigInt(s.spot), BigInt(s.validUntil), s.holderAccount ? new PublicKey(s.holderAccount) : undefined),
  ];
}

export type SignedLoan = {
  loan: Record<string, string>;
  address: string;
  message: string;
  signature: string;
  oracle: string;
};

/** Borrow: the signature check, a USDC account if the wallet has none, then the loan itself. */
export function borrowIxs(s: SignedLoan, usdcMint: PublicKey): TransactionInstruction[] {
  const x = s.loan;
  const l: LoanQuote = {
    loanId: BigInt(x.loanId), borrower: new PublicKey(x.borrower), collateralMint: new PublicKey(x.collateralMint),
    collateralAmount: BigInt(x.collateralAmount), principal: BigInt(x.principal), fee: BigInt(x.fee), strike: BigInt(x.strike),
    expiry: BigInt(x.expiry), validUntil: BigInt(x.validUntil),
  };
  const usdc = getAssociatedTokenAddressSync(usdcMint, l.borrower);
  return [
    createAssociatedTokenAccountIdempotentInstruction(l.borrower, usdc, l.borrower, usdcMint),
    ed25519Ix(new PublicKey(s.oracle), b64(s.message), b64(s.signature)),
    openLoanIx(l, usdc, getAssociatedTokenAddressSync(l.collateralMint, l.borrower)),
  ];
}

/** Pay a loan back and take the tokens home. */
export function repayIxs(borrower: PublicKey, loanId: bigint, collateralMint: PublicKey, usdcMint: PublicKey): TransactionInstruction[] {
  const back = getAssociatedTokenAddressSync(collateralMint, borrower);
  return [
    createAssociatedTokenAccountIdempotentInstruction(borrower, back, borrower, collateralMint),
    repayLoanIx(borrower, loanId, getAssociatedTokenAddressSync(usdcMint, borrower), back),
  ];
}

/** How many of a token a wallet holds, in whole tokens. */
export async function tokenBalance(c: Connection, owner: PublicKey, mint: PublicKey) {
  return c.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner), "confirmed").then((r) => Number(r.value.uiAmount ?? 0), () => 0);
}

export function depositIxs(owner: PublicKey, usdcMint: PublicKey, amount: bigint) {
  return [depositIx(owner, getAssociatedTokenAddressSync(usdcMint, owner), amount)];
}

export function withdrawIxs(owner: PublicKey, usdcMint: PublicKey, shares: bigint) {
  const ata = getAssociatedTokenAddressSync(usdcMint, owner);
  return [createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, usdcMint), withdrawIx(owner, ata, shares)];
}

export const fmtUsd = (n: number, d = 2) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtPrice = (n: number) =>
  n >= 1 ? fmtUsd(n) : n === 0 ? "$0" : "$" + n.toPrecision(4).replace(/(\.\d*?[1-9])0+$/, "$1");
export const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
export const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
export const explorer = (kind: "tx" | "address", v: string) => `https://explorer.solana.com/${kind}/${v}?cluster=devnet`;

/**
 * Whole-wallet cover: one transaction per policy (a signed quote is too big to fit two in one),
 * all on the same blockhash so the wallet can sign them together. Each is tried on devnet first;
 * the ones Solana would reject come back with a plain reason instead of a transaction.
 */
export async function buildChecked(c: Connection, payer: PublicKey, batches: TransactionInstruction[][]) {
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  return Promise.all(
    batches.map(async (ixs) => {
      const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }),
        ...ixs,
      );
      const sim = await c
        .simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, commitment: "confirmed" })
        .catch(() => null);
      return sim?.value.err ? { tx: null, error: explainFailure(sim.value.logs, sim.value.err) } : { tx, error: null };
    }),
  );
}

/** Send transactions a wallet has already signed, and wait for each. */
export async function sendSigned(c: Connection, txs: Transaction[]) {
  return Promise.all(
    txs.map(async (tx) => {
      try {
        const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 5 });
        await confirm(c, sig, 90_000);
        return { sig, error: null as string | null };
      } catch (e) {
        return { sig: null, error: (e as Error).message };
      }
    }),
  );
}

/** A link that opens Parachute's cover Blink for a token: buy it from the post, on devnet. */
export const blinkLink = (origin: string, token: string, days: 1 | 7 = 7) =>
  `https://dial.to/?action=${encodeURIComponent(`solana-action:${origin}/api/actions/cover?token=${encodeURIComponent(token)}&days=${days}`)}&cluster=devnet`;

/** Open X with a post ready to send. The person still presses Post themselves. */
export const xPostLink = (text: string, url: string) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;

/** Send a transaction the server already built and part-signed: try it on devnet first, then the wallet signs last. */
export async function sendPrebuilt(c: Connection, b64tx: string, send: (tx: VersionedTransaction, c: Connection) => Promise<string>) {
  const tx = VersionedTransaction.deserialize(b64(b64tx));
  const sim = await c.simulateTransaction(tx, { sigVerify: false, commitment: "confirmed" }).catch(() => null);
  if (sim?.value.err) throw new Error(explainFailure(sim.value.logs, sim.value.err));
  return confirm(c, await send(tx, c));
}

// ---- Tradable cover ----

/** Make an open cover into one token. Whoever holds it owns the cover from then on. */
export const tokenizeIxs = (owner: PublicKey, policy: PublicKey) => [tokenizePolicyIx(owner, policy)];

/** Send a cover token to another wallet, which then owns the cover. */
export function sendCoverIxs(from: PublicKey, to: PublicKey, policy: PublicKey) {
  const mint = coverMintPda(policy);
  const toAta = coverAta(mint, to);
  return [
    createAssociatedTokenAccountIdempotentInstruction(from, toAta, to, mint, TOKEN_2022_PROGRAM_ID),
    createTransferCheckedInstruction(coverAta(mint, from), mint, toAta, from, 1n, 0, [], TOKEN_2022_PROGRAM_ID),
  ];
}

/** Offer a cover token for sale at a price in USDC. */
export const listIxs = (seller: PublicKey, policy: PublicKey, priceUsd: number) => [
  listCoverIx(seller, policy, BigInt(Math.round(priceUsd * 1e6))),
];

/** Buy a cover token someone listed: USDC to them, the token to you, in one step. */
export function buyListedIxs(buyer: PublicKey, l: { seller: string; policy: string; price: number }, usdcMint: PublicKey) {
  const seller = new PublicKey(l.seller);
  const policy = new PublicKey(l.policy);
  return [
    createAssociatedTokenAccountIdempotentInstruction(buyer, getAssociatedTokenAddressSync(usdcMint, seller, true), seller, usdcMint),
    buyCoverIx(buyer, { seller, policy, coverMint: coverMintPda(policy) }, BigInt(Math.round(l.price * 1e6)), usdcMint),
  ];
}

/** Take a cover token off sale, and remove the listing's right to move it. */
export function cancelListIxs(seller: PublicKey, policy: PublicKey) {
  const mint = coverMintPda(policy);
  return [cancelListingIx(seller, mint), createRevokeInstruction(coverAta(mint, seller), seller, [], TOKEN_2022_PROGRAM_ID)];
}

// ---------- creator-backed floors ----------

/** Start a free-floor offer: the budget goes into the offer, and each wallet can claim one floor from it. */
export function backIxs(
  creator: PublicKey,
  usdcMint: PublicKey,
  t: { coveredMint: PublicKey; coverUsd: number; floorPct: number; tenorDays: number; maxPremium: bigint; openDays: number; budget: bigint },
) {
  const id = new BigUint64Array(1);
  crypto.getRandomValues(id);
  const backingId = id[0];
  const ata = getAssociatedTokenAddressSync(usdcMint, creator);
  return {
    backing: backingPda(creator, backingId),
    ixs: [
      createBackingIx(
        creator,
        {
          backingId, coveredMint: t.coveredMint, coverPerWallet: BigInt(Math.round(t.coverUsd * 1e6)), floorBps: 10_000 - t.floorPct * 100,
          tenorDays: t.tenorDays, maxPremium: t.maxPremium, openDays: t.openDays, budget: t.budget,
        },
        usdcMint,
        ata,
      ),
    ],
  };
}

/** Claim a free floor: the oracle's signed price, then the claim. The offer pays; the wallet pays only the network fee. */
export function claimBackedIxs(s: SignedQuote, backing: PublicKey): TransactionInstruction[] {
  return [ed25519Ix(new PublicKey(s.oracle), b64(s.message), b64(s.signature)), claimBackedCoverIx(backing, parseQuote(s))];
}

/** After an offer ends, what is left goes back to the creator. */
export function closeBackingIxs(creator: PublicKey, backing: PublicKey, usdcMint: PublicKey) {
  const ata = getAssociatedTokenAddressSync(usdcMint, creator);
  return [createAssociatedTokenAccountIdempotentInstruction(creator, ata, creator, usdcMint), closeBackingIx(creator, backing, ata)];
}
