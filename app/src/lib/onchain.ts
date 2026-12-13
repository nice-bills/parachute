// Parachute program client: PDAs, instruction builders and account decoders.
// Written by hand against program/programs/parachute/src/lib.rs (the program ships no IDL).
import { PublicKey, TransactionInstruction, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, Ed25519Program } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { sha256 } from "@noble/hashes/sha2";

export const PROGRAM_ID = new PublicKey(process.env.NEXT_PUBLIC_PROGRAM_ID ?? "4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP");
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? "https://api.devnet.solana.com";
export const USDC_DECIMALS = 6;
export const PRICE_SCALE = 10n ** 18n;

const enc = new TextEncoder();
export const pda = (...seeds: (Uint8Array | Buffer)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const configPda = () => pda(enc.encode("config"));
export const vaultPda = () => pda(enc.encode("vault"));
export const lpPda = (owner: PublicKey) => pda(enc.encode("lp"), owner.toBytes());
export const policyPda = (id: bigint) => pda(enc.encode("policy"), u64(id));
export const indexPda = (mint: PublicKey) => pda(enc.encode("index"), mint.toBytes());
export const bookPda = () => pda(enc.encode("book"));
export const loanPda = (id: bigint) => pda(enc.encode("loan"), u64(id));
export const escrowPda = (id: bigint) => pda(enc.encode("escrow"), u64(id));
/** The one-token mint a cover becomes when its owner makes it a token. */
export const coverMintPda = (policy: PublicKey) => pda(enc.encode("cover"), policy.toBytes());
export const listingPda = (mint: PublicKey, seller: PublicKey) => pda(enc.encode("listing"), mint.toBytes(), seller.toBytes());
/** A wallet's account for a cover token (cover tokens live on the Token-2022 program). */
export const coverAta = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);

// ---------- byte helpers ----------
export function u64(v: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
}
export function i64(v: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, v, true);
  return b;
}
export function u128(v: bigint): Uint8Array {
  return concat(u64(v & 0xffffffffffffffffn), u64(v >> 64n));
}
export function u16(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v, true);
  return b;
}
export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const disc = (name: string) => sha256(enc.encode(`global:${name}`)).slice(0, 8);
const accDisc = (name: string) => sha256(enc.encode(`account:${name}`)).slice(0, 8);

/** USD price as a 1e18-scaled integer, exact to 12 significant digits. */
export function priceToU128(usd: number): bigint {
  const s = usd.toExponential(12); // d.dddddddddddde±x
  const [m, e] = s.split("e");
  const digits = BigInt(m.replace(".", ""));
  const exp = Number(e) - 12 + 18;
  return exp >= 0 ? digits * 10n ** BigInt(exp) : digits / 10n ** BigInt(-exp);
}
export const u128ToPrice = (v: bigint) => Number(v) / 1e18;

// ---------- signed messages ----------
export type Quote = {
  policyId: bigint;
  buyer: PublicKey;
  coveredMint: PublicKey;
  cover: bigint; // USDC base units
  premium: bigint;
  s0: bigint;
  floor: bigint;
  limit: bigint;
  start: bigint;
  expiry: bigint;
  validUntil: bigint;
};

export function quoteBody(q: Quote): Uint8Array {
  return concat(
    u64(q.policyId), q.buyer.toBytes(), q.coveredMint.toBytes(), u64(q.cover), u64(q.premium),
    u128(q.s0), u128(q.floor), u128(q.limit), i64(q.start), i64(q.expiry), i64(q.validUntil),
  );
}
export const quoteMessage = (q: Quote) => concat(enc.encode("PARACHUTE_QUOTE1"), quoteBody(q));
/** What the oracle signs to buy a policy back: the policy, its owner, the USDC price, the spot it used, and a deadline. */
export const saleMessage = (policy: PublicKey, owner: PublicKey, price: bigint, spot: bigint, validUntil: bigint) =>
  concat(enc.encode("PARACHUTE_SELL01"), policy.toBytes(), owner.toBytes(), u64(price), u128(spot), i64(validUntil));
export const settleMessage = (policy: PublicKey, mint: PublicKey, price: bigint, expiry: bigint) =>
  concat(enc.encode("PARACHUTE_SETTL1"), policy.toBytes(), mint.toBytes(), u128(price), i64(expiry));

// ---------- instructions ----------
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isSigner, isWritable });

export function ed25519Ix(oracle: PublicKey, message: Uint8Array, signature: Uint8Array) {
  return Ed25519Program.createInstructionWithPublicKey({ publicKey: oracle.toBytes(), message, signature });
}

export function initializeIx(admin: PublicKey, usdcMint: PublicKey, oracle: PublicKey, maxUtilBps: number) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(admin, true, true), meta(configPda(), true), meta(usdcMint), meta(vaultPda(), true), meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId)],
    data: Buffer.from(concat(disc("initialize"), oracle.toBytes(), u16(maxUtilBps))),
  });
}

export function setOracleIx(admin: PublicKey, oracle: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(admin, false, true), meta(configPda(), true)],
    data: Buffer.from(concat(disc("set_oracle"), oracle.toBytes())),
  });
}

export function depositIx(depositor: PublicKey, depositorUsdc: PublicKey, amount: bigint) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(depositor, true, true), meta(configPda(), true), meta(bookPda()), meta(vaultPda(), true), meta(depositorUsdc, true), meta(lpPda(depositor), true), meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId)],
    data: Buffer.from(concat(disc("deposit"), u64(amount))),
  });
}

export function withdrawIx(owner: PublicKey, ownerUsdc: PublicKey, shares: bigint) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(owner, false, true), meta(configPda(), true), meta(bookPda()), meta(vaultPda(), true), meta(ownerUsdc, true), meta(lpPda(owner), true), meta(TOKEN_PROGRAM_ID)],
    data: Buffer.from(concat(disc("withdraw"), u64(shares))),
  });
}

export function buyPolicyIx(q: Quote, buyerUsdc: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(q.buyer, true, true), meta(configPda(), true), meta(vaultPda(), true), meta(buyerUsdc, true),
      meta(q.coveredMint), meta(policyPda(q.policyId), true), meta(SYSVAR_INSTRUCTIONS_PUBKEY),
      meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("buy_policy"), quoteBody(q))),
  });
}

export function settlePolicyIx(cranker: PublicKey, policy: PublicKey, ownerUsdc: PublicKey, settlePrice: bigint, holderAccount?: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(cranker, false, true), meta(configPda(), true), meta(vaultPda(), true), meta(policy, true), meta(ownerUsdc, true), meta(SYSVAR_INSTRUCTIONS_PUBKEY), meta(TOKEN_PROGRAM_ID), ...(holderAccount ? [meta(holderAccount)] : [])],
    data: Buffer.from(concat(disc("settle_policy"), u128(settlePrice))),
  });
}

export function sellBackIx(owner: PublicKey, policy: PublicKey, ownerUsdc: PublicKey, price: bigint, spot: bigint, validUntil: bigint, holderAccount?: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(owner, false, true), meta(configPda(), true), meta(vaultPda(), true), meta(policy, true), meta(ownerUsdc, true), meta(SYSVAR_INSTRUCTIONS_PUBKEY), meta(TOKEN_PROGRAM_ID), ...(holderAccount ? [meta(holderAccount)] : [])],
    data: Buffer.from(concat(disc("sell_back"), u64(price), u128(spot), i64(validUntil))),
  });
}

// ---------- loans with no liquidation ----------

export type LoanQuote = {
  loanId: bigint;
  borrower: PublicKey;
  collateralMint: PublicKey;
  collateralAmount: bigint; // token base units
  principal: bigint; // USDC base units
  fee: bigint;
  strike: bigint; // 1e18-scaled price per token
  expiry: bigint;
  validUntil: bigint;
};
export const loanBody = (l: LoanQuote) =>
  concat(
    u64(l.loanId), l.borrower.toBytes(), l.collateralMint.toBytes(), u64(l.collateralAmount), u64(l.principal), u64(l.fee),
    u128(l.strike), i64(l.expiry), i64(l.validUntil),
  );
export const loanMessage = (l: LoanQuote) => concat(enc.encode("PARACHUTE_LOAN01"), loanBody(l));

export function initBookIx(admin: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(admin, true, true), meta(configPda()), meta(bookPda(), true), meta(SystemProgram.programId)],
    data: Buffer.from(disc("init_book")),
  });
}

export function openLoanIx(l: LoanQuote, borrowerUsdc: PublicKey, borrowerCollateral: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(l.borrower, true, true), meta(configPda(), true), meta(bookPda(), true), meta(vaultPda(), true), meta(borrowerUsdc, true),
      meta(l.collateralMint), meta(borrowerCollateral, true), meta(loanPda(l.loanId), true), meta(escrowPda(l.loanId), true),
      meta(SYSVAR_INSTRUCTIONS_PUBKEY), meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("open_loan"), loanBody(l))),
  });
}

export function repayLoanIx(borrower: PublicKey, loanId: bigint, borrowerUsdc: PublicKey, borrowerCollateral: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(borrower, false, true), meta(configPda()), meta(bookPda(), true), meta(vaultPda(), true), meta(loanPda(loanId), true),
      meta(escrowPda(loanId), true), meta(borrowerUsdc, true), meta(borrowerCollateral, true), meta(TOKEN_PROGRAM_ID),
    ],
    data: Buffer.from(disc("repay_loan")),
  });
}

export function closeUnpaidLoanIx(cranker: PublicKey, loanId: bigint) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(cranker, false, true), meta(configPda(), true), meta(bookPda(), true), meta(loanPda(loanId), true)],
    data: Buffer.from(disc("close_unpaid_loan")),
  });
}

export function publishIndexIx(oracle: PublicKey, mint: PublicKey, price: bigint, ratesBps: number[], pAnyBps: number[]) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(oracle, true, true), meta(configPda()), meta(indexPda(mint), true), meta(SystemProgram.programId)],
    data: Buffer.from(concat(disc("publish_index"), mint.toBytes(), u128(price), ...ratesBps.map(u16), ...pAnyBps.map(u16))),
  });
}

// ---------- decoders ----------
class R {
  o = 8;
  constructor(private d: Uint8Array) {}
  private dv() { return new DataView(this.d.buffer, this.d.byteOffset, this.d.byteLength); }
  pk() { const p = new PublicKey(this.d.slice(this.o, this.o + 32)); this.o += 32; return p; }
  u64() { const v = this.dv().getBigUint64(this.o, true); this.o += 8; return v; }
  i64() { const v = this.dv().getBigInt64(this.o, true); this.o += 8; return v; }
  u128() { const lo = this.u64(); const hi = this.u64(); return lo + (hi << 64n); }
  u16() { const v = this.dv().getUint16(this.o, true); this.o += 2; return v; }
  u32() { const v = this.dv().getUint32(this.o, true); this.o += 4; return v; }
  u8() { return this.d[this.o++]; }
}
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export type Config = ReturnType<typeof decodeConfig>;
export function decodeConfig(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("Config"))) throw new Error("not a Config account");
  const r = new R(d);
  return {
    admin: r.pk(), oracle: r.pk(), usdcMint: r.pk(), vault: r.pk(), totalShares: r.u64(), reserved: r.u64(),
    maxUtilBps: r.u16(), policiesSold: r.u64(), premiumsEarned: r.u64(), claimsPaid: r.u64(), bump: r.u8(), vaultBump: r.u8(),
  };
}

export type Policy = ReturnType<typeof decodePolicy>;
export const POLICY_DISC = () => accDisc("Policy");
export function decodePolicy(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("Policy"))) throw new Error("not a Policy account");
  const r = new R(d);
  return {
    policyId: r.u64(), owner: r.pk(), coveredMint: r.pk(), cover: r.u64(), premium: r.u64(), s0: r.u128(),
    floor: r.u128(), limit: r.u128(), start: r.i64(), expiry: r.i64(), maxPayout: r.u64(), status: r.u8(),
    settlePrice: r.u128(), payout: r.u64(), bump: r.u8(),
  };
}

export function decodeLp(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("LpPosition"))) throw new Error("not an LpPosition account");
  const r = new R(d);
  return { owner: r.pk(), shares: r.u64(), bump: r.u8() };
}

export const INDEX_DISC = () => accDisc("ProtectionIndex");
export function decodeIndex(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("ProtectionIndex"))) throw new Error("not a ProtectionIndex account");
  const r = new R(d);
  return {
    mint: r.pk(), price: r.u128(),
    ratesBps: Array.from({ length: 6 }, () => r.u16()),
    pAnyBps: Array.from({ length: 6 }, () => r.u16()),
    updatedAt: r.i64(), bump: r.u8(),
  };
}

export const LOAN_DISC = () => accDisc("Loan");
export function decodeLoan(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("Loan"))) throw new Error("not a Loan account");
  const r = new R(d);
  return {
    loanId: r.u64(), borrower: r.pk(), collateralMint: r.pk(), collateralAmount: r.u64(), principal: r.u64(), fee: r.u64(),
    strike: r.u128(), start: r.i64(), expiry: r.i64(), status: r.u8(), bump: r.u8(), escrowBump: r.u8(),
  };
}
export const LOAN_STATUS = ["Open", "Repaid", "Kept by the vault"] as const;

export function decodeBook(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("Book"))) throw new Error("not a Book account");
  const r = new R(d);
  return { lent: r.u64(), opened: r.u64(), repaid: r.u64(), defaulted: r.u64(), bump: r.u8() };
}

export const STATUS = ["Open", "Expired, no payout", "Paid out", "Sold back"] as const;

// ---- Tradable cover: a cover becomes one token that whoever holds it owns. ----

export function tokenizePolicyIx(owner: PublicKey, policy: PublicKey) {
  const mint = coverMintPda(policy);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(owner, true, true), meta(configPda()), meta(policy, true), meta(mint, true), meta(coverAta(mint, owner), true),
      meta(TOKEN_2022_PROGRAM_ID), meta(ASSOCIATED_TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(disc("tokenize_policy")),
  });
}

export function listCoverIx(seller: PublicKey, policy: PublicKey, price: bigint) {
  const mint = coverMintPda(policy);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(seller, true, true), meta(policy), meta(mint), meta(coverAta(mint, seller), true), meta(listingPda(mint, seller), true),
      meta(TOKEN_2022_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("list_cover"), u64(price))),
  });
}

export function buyCoverIx(buyer: PublicKey, l: { seller: PublicKey; policy: PublicKey; coverMint: PublicKey }, maxPrice: bigint, usdcMint: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(buyer, true, true), meta(configPda()), meta(l.policy), meta(listingPda(l.coverMint, l.seller), true), meta(l.seller, true),
      meta(l.coverMint), meta(coverAta(l.coverMint, l.seller), true), meta(coverAta(l.coverMint, buyer), true),
      meta(getAssociatedTokenAddressSync(usdcMint, buyer, true), true), meta(getAssociatedTokenAddressSync(usdcMint, l.seller, true), true),
      meta(TOKEN_PROGRAM_ID), meta(TOKEN_2022_PROGRAM_ID), meta(ASSOCIATED_TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("buy_cover"), u64(maxPrice))),
  });
}

export function cancelListingIx(seller: PublicKey, coverMint: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(seller, true, true), meta(listingPda(coverMint, seller), true)],
    data: Buffer.from(disc("cancel_listing")),
  });
}

export const LISTING_DISC = () => accDisc("Listing");
export function decodeListing(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("Listing"))) throw new Error("not a Listing account");
  const r = new R(d);
  return { seller: r.pk(), policy: r.pk(), coverMint: r.pk(), price: r.u64(), listedAt: r.i64(), bump: r.u8() };
}

// ---- Auto-renew: a budget put in once buys the next cover each period. ----

export const planPda = (owner: PublicKey, planId: bigint) => pda(enc.encode("plan"), owner.toBytes(), u64(planId));
export const planEscrowPda = (plan: PublicKey) => pda(enc.encode("plan_escrow"), plan.toBytes());

export type PlanTerms = { planId: bigint; coveredMint: PublicKey; cover: bigint; floorBps: number; tenorDays: number; maxPremium: bigint; budget: bigint };

export function createPlanIx(owner: PublicKey, t: PlanTerms, usdcMint: PublicKey, ownerUsdc: PublicKey) {
  const plan = planPda(owner, t.planId);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(owner, true, true), meta(configPda()), meta(usdcMint), meta(t.coveredMint), meta(plan, true), meta(planEscrowPda(plan), true),
      meta(ownerUsdc, true), meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("create_plan"), u64(t.planId), u64(t.cover), u16(t.floorBps), u16(t.tenorDays), u64(t.maxPremium), u64(t.budget))),
  });
}

export function renewPlanIx(payer: PublicKey, plan: PublicKey, q: Quote) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(payer, true, true), meta(plan, true), meta(planEscrowPda(plan), true), meta(configPda(), true), meta(vaultPda(), true),
      meta(policyPda(q.policyId), true), meta(SYSVAR_INSTRUCTIONS_PUBKEY), meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("renew_plan"), quoteBody(q))),
  });
}

export function stopPlanIx(owner: PublicKey, plan: PublicKey, ownerUsdc: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(owner, true, true), meta(plan, true), meta(planEscrowPda(plan), true), meta(configPda()), meta(ownerUsdc, true), meta(TOKEN_PROGRAM_ID)],
    data: Buffer.from(disc("stop_plan")),
  });
}

export const PLAN_DISC = () => accDisc("Plan");
export type Plan = ReturnType<typeof decodePlan>;
export function decodePlan(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("Plan"))) throw new Error("not a Plan account");
  const r = new R(d);
  return {
    owner: r.pk(), planId: r.u64(), coveredMint: r.pk(), cover: r.u64(), floorBps: r.u16(), tenorSecs: r.i64(),
    maxPremium: r.u64(), budget: r.u64(), spent: r.u64(), periods: r.u32(), currentExpiry: r.i64(), lastPolicy: r.pk(),
    bump: r.u8(), escrowBump: r.u8(),
  };
}

// ---- Creator-backed floors: a creator puts USDC aside, each wallet claims one free floor. ----

export const backingPda = (creator: PublicKey, backingId: bigint) => pda(enc.encode("backing"), creator.toBytes(), u64(backingId));
export const backingEscrowPda = (backing: PublicKey) => pda(enc.encode("backing_escrow"), backing.toBytes());
export const backedClaimPda = (backing: PublicKey, buyer: PublicKey) => pda(enc.encode("backed"), backing.toBytes(), buyer.toBytes());

export type BackingTerms = {
  backingId: bigint; coveredMint: PublicKey; coverPerWallet: bigint; floorBps: number; tenorDays: number; maxPremium: bigint; openDays: number; budget: bigint;
};

export function createBackingIx(creator: PublicKey, t: BackingTerms, usdcMint: PublicKey, creatorUsdc: PublicKey) {
  const backing = backingPda(creator, t.backingId);
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(creator, true, true), meta(configPda()), meta(usdcMint), meta(t.coveredMint), meta(backing, true), meta(backingEscrowPda(backing), true),
      meta(creatorUsdc, true), meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("create_backing"), u64(t.backingId), u64(t.coverPerWallet), u16(t.floorBps), u16(t.tenorDays), u64(t.maxPremium), u16(t.openDays), u64(t.budget))),
  });
}

export function claimBackedCoverIx(backing: PublicKey, q: Quote) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      meta(q.buyer, true, true), meta(backing, true), meta(backingEscrowPda(backing), true), meta(backedClaimPda(backing, q.buyer), true),
      meta(configPda(), true), meta(vaultPda(), true), meta(policyPda(q.policyId), true), meta(SYSVAR_INSTRUCTIONS_PUBKEY),
      meta(TOKEN_PROGRAM_ID), meta(SystemProgram.programId),
    ],
    data: Buffer.from(concat(disc("claim_backed_cover"), quoteBody(q))),
  });
}

export function closeBackingIx(creator: PublicKey, backing: PublicKey, creatorUsdc: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [meta(creator, true, true), meta(backing, true), meta(backingEscrowPda(backing), true), meta(configPda()), meta(creatorUsdc, true), meta(TOKEN_PROGRAM_ID)],
    data: Buffer.from(disc("close_backing")),
  });
}

export const BACKING_DISC = () => accDisc("Backing");
export type Backing = ReturnType<typeof decodeBacking>;
export function decodeBacking(d: Uint8Array) {
  if (!same(d.slice(0, 8), accDisc("Backing"))) throw new Error("not a Backing account");
  const r = new R(d);
  return {
    creator: r.pk(), backingId: r.u64(), coveredMint: r.pk(), coverPerWallet: r.u64(), floorBps: r.u16(), tenorSecs: r.i64(),
    maxPremium: r.u64(), endsAt: r.i64(), budget: r.u64(), spent: r.u64(), claims: r.u32(), bump: r.u8(), escrowBump: r.u8(),
  };
}
