import { NextResponse, connection as dynamicRequest } from "next/server";
import nacl from "tweetnacl";
import { Keypair, PublicKey, Transaction, TransactionInstruction, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { connection, readConfig } from "@/lib/server/chain";
import { oracle, sign } from "@/lib/server/oracle";
import {
  buyPolicyIx, ed25519Ix, quoteMessage, settleMessage, settlePolicyIx, withdrawIx, publishIndexIx, decodePolicy, saleMessage, sellBackIx, decodeLp, lpPda,
  priceToU128, Quote, PROGRAM_ID, POLICY_DISC, LoanQuote, loanMessage, openLoanIx, repayLoanIx, closeUnpaidLoanIx,
  coverMintPda, coverAta, tokenizePolicyIx, buyCoverIx, cancelListingIx,
} from "@/lib/onchain";
import { holderOf, listListings } from "@/lib/server/covers";
import { listLoans } from "@/lib/server/loans";
import { TEST_TOKENS } from "@/lib/testTokens";
import bs58 from "bs58";

// Run real attack transactions against the deployed program as simulations: same
// program, same accounts, same checks, but nothing is sent. Each attack names the
// error the program must answer with.
const BONK = new PublicKey("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const ADMIN = new PublicKey(process.env.NEXT_PUBLIC_ADMIN ?? "HCQBmpzMMG6w3NYzaLPBDqF5mr1ssMWwXAhNBbNH7UvR");

async function simulate(ixs: TransactionInstruction[], payer: PublicKey) {
  const { blockhash } = await connection.getLatestBlockhash();
  const tx = new Transaction({ feePayer: payer, recentBlockhash: blockhash }).add(...ixs);
  const r = await connection.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true });
  const logs = r.value.logs ?? [];
  const named =
    logs.map((l) => /Error Code: (\w+)/.exec(l)?.[1]).find(Boolean) ??
    (logs.some((l) => /insufficient funds/i.test(l)) ? "InsufficientFunds" : undefined) ??
    (logs.some((l) => /already in use/i.test(l)) ? "AlreadyInUse" : undefined);
  const code = named ?? (r.value.err ? JSON.stringify(r.value.err) : "accepted");
  return { code, logs: logs.slice(-6) };
}

const CACHE_TTL_MS = 120_000;
const FRESH_COOLDOWN_MS = 30_000;
let cachedRedteam: { at: number; body: unknown } | null = null;
let inFlight: Promise<unknown> | null = null;

async function runRedteam() {
  const cfg = await readConfig();
    const usdc = getAssociatedTokenAddressSync(cfg.usdcMint, ADMIN);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const s0 = priceToU128(0.00000186);
    const base = (over: Partial<Quote> = {}): Quote => ({
      policyId: BigInt(Math.floor(Math.random() * 2 ** 48)), buyer: ADMIN, coveredMint: BONK, cover: 1_000_000_000n,
      premium: 25_000_000n, s0, floor: (s0 * 8n) / 10n, limit: (s0 * 4n) / 10n, start: now, expiry: now + 7n * 86400n,
      validUntil: now + 60n, ...over,
    });
    const fake = Keypair.generate();
    const signedBy = (k: Keypair | null, msg: Uint8Array) =>
      k ? ed25519Ix(k.publicKey, msg, nacl.sign.detached(msg, k.secretKey)) : ed25519Ix(oracle().publicKey, msg, sign(msg));

    // An open policy to attack, if there is one.
    const pols = await connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(POLICY_DISC()) } }] });
    const all = pols.map((p) => ({ key: p.pubkey, p: decodePolicy(p.account.data) }));
    const open = all.find((x) => x.p.status === 0 && Number(x.p.expiry) * 1000 > Date.now());
    const ended = all.find((x) => x.p.status === 0 && Number(x.p.expiry) * 1000 <= Date.now()) ?? open;
    // Sell-back attacks need an open policy someone else owns, and one already sold back.
    const isToken = (x: { key: PublicKey; p: { owner: PublicKey } }) => x.p.owner.equals(coverMintPda(x.key));
    const othersOpen = all.find((x) => x.p.status === 0 && Number(x.p.expiry) * 1000 > Date.now() + 3600_000 && !x.p.owner.equals(ADMIN) && !isToken(x));
    // Tradable cover: open covers made into tokens, who holds them, and what is for sale.
    const tokens = [];
    for (const x of all.filter((x) => x.p.status === 0 && isToken(x))) {
      const h = await holderOf(x.key, x.p.owner).catch(() => null);
      if (h) tokens.push({ ...x, h });
    }
    const liveTokens = tokens.filter((t) => Number(t.p.expiry) * 1000 > Date.now());
    const adminTok = liveTokens.find((t) => t.h.holder.equals(ADMIN));
    const otherTok = liveTokens.find((t) => !t.h.holder.equals(ADMIN));
    const endedTok = tokens.find((t) => Number(t.p.expiry) * 1000 <= Date.now());
    const listing = (await listListings().catch(() => [])).find((l) => l.live && l.seller !== ADMIN.toBase58());
    const skip = (why: string) => Promise.resolve({ code: "skipped", logs: [why] });
    const soldBack = all.find((x) => x.p.status === 3);
    const sale = (x: { key: PublicKey; p: { owner: PublicKey } }, price: bigint, by: Keypair | null, sendPrice = price, signer = x.p.owner) => {
      const msg = saleMessage(x.key, x.p.owner, price, s0, now + 60n);
      const ata = getAssociatedTokenAddressSync(cfg.usdcMint, signer);
      return simulate([signedBy(by, msg), sellBackIx(signer, x.key, ata, sendPrice, s0, now + 60n)], signer);
    };

    // Loans: an open one someone else took out, to attack.
    const TBONK = new PublicKey(TEST_TOKENS[0].mint);
    const adminBonk = getAssociatedTokenAddressSync(TBONK, ADMIN);
    const openLoan = (await listLoans().catch(() => [])).find((l) => l.status === "Open" && l.borrower !== ADMIN.toBase58() && Date.now() / 1000 < l.expiry);
    const loanBase = (over: Partial<LoanQuote> = {}): LoanQuote => ({
      loanId: BigInt(Math.floor(Math.random() * 2 ** 48)), borrower: ADMIN, collateralMint: TBONK, collateralAmount: 100_000_000_000n,
      principal: 50_000_000n, fee: 200_000n, strike: priceToU128(0.000001), expiry: now + 7n * 86400n, validUntil: now + 60n, ...over,
    });
    const borrowSim = (signed: LoanQuote, sent: LoanQuote, by: Keypair | null, signer = ADMIN) => {
      const ix = openLoanIx(sent, usdc, adminBonk);
      ix.keys[0] = { pubkey: signer, isSigner: true, isWritable: true };
      return simulate([signedBy(by, loanMessage(signed)), ix], signer);
    };

    const attacks: { name: string; how: string; expect: string; run: () => Promise<{ code: string; logs: string[] }> }[] = [
      {
        name: "Pay a cent instead of the quoted premium",
        how: "Take a real signed quote and lower the premium to $0.01 before sending it.",
        expect: "BadSignature",
        run: () => { const q = base(); return simulate([signedBy(null, quoteMessage(q)), buyPolicyIx({ ...q, premium: 10_000n }, usdc)], ADMIN); },
      },
      {
        name: "Write your own quote",
        how: "Sign a quote with your own key instead of Parachute's price signer.",
        expect: "WrongOracle",
        run: () => { const q = base({ premium: 1n }); return simulate([signedBy(fake, quoteMessage(q)), buyPolicyIx(q, usdc)], ADMIN); },
      },
      {
        name: "Skip the signature check",
        how: "Send the purchase without the signature instruction in front of it.",
        expect: "MissingSignature",
        run: () => simulate([buyPolicyIx(base(), usdc)], ADMIN),
      },
      {
        name: "Use an old quote after the price moved",
        how: "Send a quote whose 90-second window has passed.",
        expect: "QuoteExpired",
        run: () => { const q = base({ validUntil: now - 10n }); return simulate([signedBy(null, quoteMessage(q)), buyPolicyIx(q, usdc)], ADMIN); },
      },
      {
        name: "Buy more cover than the vault can pay",
        how: "Ask for $10 million of cover against a $50,000 vault.",
        expect: "VaultFull",
        run: () => { const q = base({ cover: 10_000_000_000_000n, premium: 1_000_000n }); return simulate([signedBy(null, quoteMessage(q)), buyPolicyIx(q, usdc)], ADMIN); },
      },
      {
        name: "Settle with a made-up crash price",
        how: "Sign a settlement price of almost zero with your own key.",
        expect: ended ? "WrongOracle" : "skipped",
        run: async () => {
          if (!ended) return { code: "skipped", logs: ["No policy to attack right now."] };
          const owner = getAssociatedTokenAddressSync(cfg.usdcMint, ended.p.owner);
          const msg = settleMessage(ended.key, ended.p.coveredMint, 1n, ended.p.expiry);
          return simulate([signedBy(fake, msg), settlePolicyIx(fake.publicKey, ended.key, owner, 1n)], ADMIN);
        },
      },
      {
        name: "Settle early, while the price is down",
        how: "Try to settle an open policy before it expires.",
        expect: open ? "NotExpired" : "skipped",
        run: async () => {
          if (!open) return { code: "skipped", logs: ["No open policy to attack right now."] };
          const owner = getAssociatedTokenAddressSync(cfg.usdcMint, open.p.owner);
          const msg = settleMessage(open.key, open.p.coveredMint, 1n, open.p.expiry);
          return simulate([signedBy(fake, msg), settlePolicyIx(fake.publicKey, open.key, owner, 1n)], ADMIN);
        },
      },
      {
        name: "Pull all the money out of the vault",
        how: "As the biggest depositor, withdraw every share while cover is open.",
        expect: cfg.reserved > 0n ? "CapitalLocked" : "skipped",
        run: async () => {
          if (cfg.reserved === 0n) return { code: "skipped", logs: ["No open cover right now."] };
          const lpAcc = await connection.getAccountInfo(lpPda(ADMIN));
          if (!lpAcc) return { code: "skipped", logs: ["The biggest depositor has no shares right now."] };
          return simulate([withdrawIx(ADMIN, usdc, decodeLp(lpAcc.data).shares)], ADMIN);
        },
      },
      {
        name: "Sell back someone else's cover",
        how: "Take a real signed buyback price for another person's policy and send it from your own wallet.",
        expect: othersOpen ? "WrongBuyer" : "skipped",
        run: async () => (othersOpen ? sale(othersOpen, 1_000_000n, null, 1_000_000n, ADMIN) : { code: "skipped", logs: ["No open policy to attack right now."] }),
      },
      {
        name: "Raise the buyback price after it's signed",
        how: "Get a signed buyback price of $1, then send it asking for $1,000.",
        expect: othersOpen ? "BadSignature" : "skipped",
        run: async () => (othersOpen ? sale(othersOpen, 1_000_000n, null, 1_000_000_000n) : { code: "skipped", logs: ["No open policy to attack right now."] }),
      },
      {
        name: "Sign your own buyback price",
        how: "Sign a buyback at the full payout with your own key instead of Parachute's price signer.",
        expect: othersOpen ? "WrongOracle" : "skipped",
        run: async () => (othersOpen ? sale(othersOpen, othersOpen.p.maxPayout, fake) : { code: "skipped", logs: ["No open policy to attack right now."] }),
      },
      {
        name: "Get paid more than the cover could ever pay",
        how: "Even with a real signature, ask the vault to buy cover back for more than its largest payout.",
        expect: othersOpen ? "BadParam" : "skipped",
        run: async () => (othersOpen ? sale(othersOpen, othersOpen.p.maxPayout + 1n, null) : { code: "skipped", logs: ["No open policy to attack right now."] }),
      },
      {
        name: "Sell the same cover back twice",
        how: "Sell back a policy that has already been sold back.",
        expect: soldBack ? "AlreadySettled" : "skipped",
        run: async () => (soldBack ? sale(soldBack, 1_000n, null) : { code: "skipped", logs: ["No sold-back policy yet."] }),
      },
      {
        name: "Borrow more than the signed loan",
        how: "Take real signed loan terms for $50 and send them asking for $5,000.",
        expect: "BadSignature",
        run: () => { const l = loanBase(); return borrowSim(l, { ...l, principal: 5_000_000_000n }, null); },
      },
      {
        name: "Write your own loan terms",
        how: "Sign a $50 loan with a fee of one cent with your own key instead of Parachute's price signer.",
        expect: "WrongOracle",
        run: () => { const l = loanBase({ fee: 10_000n }); return borrowSim(l, l, fake); },
      },
      {
        name: "Borrow on someone else's signed terms",
        how: "Take loan terms signed for another wallet and send them from your own.",
        expect: "WrongBuyer",
        run: () => { const l = loanBase({ borrower: fake.publicKey }); return borrowSim(l, l, null); },
      },
      {
        name: "Borrow on old terms after the price moved",
        how: "Send loan terms whose 90-second window has passed.",
        expect: "QuoteExpired",
        run: () => { const l = loanBase({ validUntil: now - 10n }); return borrowSim(l, l, null); },
      },
      {
        name: "Borrow more than the vault can lend",
        how: "Even with a real signature, borrow $10 million from a $50,000 vault.",
        expect: "VaultFull",
        run: () => { const l = loanBase({ principal: 10_000_000_000_000n, fee: 1_000_000n }); return borrowSim(l, l, null); },
      },
      {
        name: "Pay back someone else's loan to take their tokens",
        how: "Repay another wallet's open loan from your own wallet, so their tokens come to you.",
        expect: openLoan ? "WrongBuyer" : "skipped",
        run: async () =>
          openLoan
            ? simulate([repayLoanIx(ADMIN, BigInt(openLoan.loanId), usdc, adminBonk)], ADMIN)
            : { code: "skipped", logs: ["No open loan to attack right now."] },
      },
      {
        name: "Close a loan early so the vault keeps the tokens",
        how: "Mark an open loan as unpaid before its due date and grace day are over.",
        expect: openLoan ? "NotExpired" : "skipped",
        run: async () =>
          openLoan ? simulate([closeUnpaidLoanIx(ADMIN, BigInt(openLoan.loanId))], ADMIN) : { code: "skipped", logs: ["No open loan to attack right now."] },
      },
      {
        name: "Make someone else's cover into a token",
        how: "Turn another wallet's open cover into a token minted to you, so the payout follows you.",
        expect: othersOpen ? "WrongBuyer" : "skipped",
        run: () => (othersOpen ? simulate([tokenizePolicyIx(ADMIN, othersOpen.key)], ADMIN) : skip("No open cover to attack right now.")),
      },
      {
        name: "Make a second token for the same cover",
        how: "Mint another token for a cover that is already a token, so two people could claim it.",
        expect: otherTok ? "AlreadyInUse" : "skipped",
        run: () => (otherTok ? simulate([tokenizePolicyIx(otherTok.h.holder, otherTok.key)], otherTok.h.holder) : skip("No cover token to attack right now.")),
      },
      {
        name: "Sell back a cover token you don't hold",
        how: "With a real signed buyback price, sell back a cover token that sits in another wallet.",
        expect: otherTok ? "WrongBuyer" : "skipped",
        run: () => {
          if (!otherTok) return skip("No cover token to attack right now.");
          const msg = saleMessage(otherTok.key, otherTok.p.owner, 1_000n, s0, now + 60n);
          return simulate([signedBy(null, msg), sellBackIx(ADMIN, otherTok.key, usdc, 1_000n, s0, now + 60n, otherTok.h.holderAccount)], ADMIN);
        },
      },
      {
        name: "Show a different cover's token as proof",
        how: "Hold the token for one cover and use it to sell back a different, bigger cover.",
        expect: adminTok && otherTok ? "WrongMint" : "skipped",
        run: () => {
          if (!adminTok || !otherTok) return skip("Needs two cover tokens in different wallets.");
          const msg = saleMessage(otherTok.key, otherTok.p.owner, 1_000n, s0, now + 60n);
          return simulate([signedBy(null, msg), sellBackIx(ADMIN, otherTok.key, usdc, 1_000n, s0, now + 60n, adminTok.h.holderAccount)], ADMIN);
        },
      },
      {
        name: "Buy a cover token for less than its price",
        how: "Send a buy for a listed cover token with a price one cent under what the seller asked.",
        expect: listing ? "BadParam" : "skipped",
        run: () => {
          if (!listing) return skip("No cover token on sale right now.");
          const l = { seller: new PublicKey(listing.seller), policy: new PublicKey(listing.policy), coverMint: new PublicKey(listing.coverMint) };
          return simulate([buyCoverIx(ADMIN, l, BigInt(Math.round(listing.price * 1e6)) - 10_000n, cfg.usdcMint)], ADMIN);
        },
      },
      {
        name: "Take someone else's cover token off sale",
        how: "Close another seller's listing from your own wallet.",
        expect: listing ? "ConstraintSeeds" : "skipped",
        run: () => {
          if (!listing) return skip("No cover token on sale right now.");
          const ix = cancelListingIx(ADMIN, new PublicKey(listing.coverMint));
          ix.keys[1].pubkey = new PublicKey(listing.address);
          return simulate([ix], ADMIN);
        },
      },
      {
        name: "Sell a cover token, then move it before the buyer pays",
        how: "List a cover token, send it to another wallet, and let a buyer's payment go through anyway.",
        expect: listing ? "InsufficientFunds" : "skipped",
        run: () => {
          if (!listing) return skip("No cover token on sale right now.");
          const seller = new PublicKey(listing.seller);
          const policy = new PublicKey(listing.policy);
          const l = { seller, policy, coverMint: new PublicKey(listing.coverMint) };
          const mint = coverMintPda(policy);
          const away = coverAta(mint, fake.publicKey);
          const move = [
            createAssociatedTokenAccountIdempotentInstruction(ADMIN, away, fake.publicKey, mint, TOKEN_2022_PROGRAM_ID),
            createTransferCheckedInstruction(coverAta(mint, seller), mint, away, seller, 1n, 0, [], TOKEN_2022_PROGRAM_ID),
          ];
          return simulate([...move, buyCoverIx(ADMIN, l, BigInt(Math.round(listing.price * 1e6)), cfg.usdcMint)], ADMIN);
        },
      },
      {
        name: "Settle a cover token to someone who doesn't hold it",
        how: "When a cover token ends, send the payout to your own wallet instead of the holder's.",
        expect: endedTok ? "WrongBuyer" : "skipped",
        run: () => {
          if (!endedTok) return skip("No ended cover token right now; this runs once one ends.");
          const msg = settleMessage(endedTok.key, endedTok.p.coveredMint, 1n, endedTok.p.expiry);
          const holder = endedTok.h.holder.equals(ADMIN) ? fake.publicKey : ADMIN;
          return simulate([signedBy(null, msg), settlePolicyIx(ADMIN, endedTok.key, getAssociatedTokenAddressSync(cfg.usdcMint, holder, true), 1n, endedTok.h.holderAccount)], ADMIN);
        },
      },
      {
        name: "Publish a fake protection index",
        how: "Write a near-zero insurance price for BONK so lenders over-lend.",
        expect: "WrongOracle",
        run: () => simulate([publishIndexIx(fake.publicKey, BONK, s0, [1, 1, 1, 1, 1, 1], [0, 0, 0, 0, 0, 0])], ADMIN),
      },
    ];

    const results = [];
    for (const a of attacks) {
      const r = await a.run();
      results.push({ name: a.name, how: a.how, expect: a.expect, got: r.code, refused: a.expect === "skipped" ? null : r.code === a.expect, logs: r.logs });
    }
    // The settle-early check runs before the signature check, so the made-up price is refused as NotExpired while the policy is open.
    const fixUp = results.find((r) => r.name.startsWith("Settle with"));
    if (fixUp && fixUp.got === "NotExpired") {
      fixUp.refused = true;
      fixUp.expect = "NotExpired, then WrongOracle after expiry";
    }
    return { program: PROGRAM_ID.toBase58(), at: new Date().toISOString(), results };
}

export async function GET(req: Request) {
  await dynamicRequest();
  try {
    const fresh = new URL(req.url).searchParams.get("fresh") === "1";
    const age = cachedRedteam ? Date.now() - cachedRedteam.at : Infinity;
    if (cachedRedteam && age < CACHE_TTL_MS && (!fresh || age < FRESH_COOLDOWN_MS)) {
      return NextResponse.json(cachedRedteam.body);
    }
    if (!inFlight) {
      inFlight = runRedteam()
        .then((body) => {
          cachedRedteam = { at: Date.now(), body };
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
