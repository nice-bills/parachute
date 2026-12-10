// End-to-end test against a local validator (or devnet): buy, settle, and the attacks
// the program must refuse. Run after scripts/setup.ts.
//   RPC_URL=http://127.0.0.1:8899 npx tsx scripts/e2e.ts
import fs from "node:fs";
import path from "node:path";
import nacl from "tweetnacl";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount, mintTo, getAccount } from "@solana/spl-token";
import {
  buyPolicyIx, settlePolicyIx, ed25519Ix, quoteMessage, settleMessage, policyPda, priceToU128, Quote,
  configPda, decodeConfig, decodePolicy, withdrawIx, lpPda, decodeLp, publishIndexIx, indexPda, decodeIndex,
} from "../src/lib/onchain";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, f), "utf8"))));
const BONK = new PublicKey("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
async function expect(name: string, f: () => Promise<unknown>, shouldFail: string | false) {
  try {
    await f();
    if (shouldFail) { fail++; console.log("FAIL", name, "succeeded but should have failed with", shouldFail); }
    else { pass++; console.log("ok  ", name); }
  } catch (e) {
    const logs = ((e as { logs?: string[] }).logs ?? []).join("\n") + String((e as Error).message);
    if (shouldFail && logs.includes(shouldFail)) { pass++; console.log("ok  ", name, "-> refused:", shouldFail); }
    else { fail++; console.log("FAIL", name, logs.slice(-600)); }
  }
}

(async () => {
  const c = new Connection(RPC, "confirmed");
  const oracle = load("oracle.json");
  const cfg = decodeConfig((await c.getAccountInfo(configPda()))!.data);
  const buyer = Keypair.generate();
  const thief = Keypair.generate();
  for (const k of [buyer, thief]) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 2 * LAMPORTS_PER_SOL));
  const buyerUsdc = (await getOrCreateAssociatedTokenAccount(c, buyer, cfg.usdcMint, buyer.publicKey)).address;
  const thiefUsdc = (await getOrCreateAssociatedTokenAccount(c, thief, cfg.usdcMint, thief.publicKey)).address;
  await mintTo(c, buyer, cfg.usdcMint, buyerUsdc, oracle, 1_000_000_000n);
  await mintTo(c, thief, cfg.usdcMint, thiefUsdc, oracle, 1_000_000_000n);

  const now = BigInt(Math.floor(Date.now() / 1000));
  const s0 = priceToU128(0.00000186);
  const mk = (over: Partial<Quote> = {}): Quote => ({
    policyId: BigInt(Math.floor(Math.random() * 2 ** 48)), buyer: buyer.publicKey, coveredMint: BONK,
    cover: 1_000_000_000n, premium: 25_000_000n, s0, floor: (s0 * 8n) / 10n, limit: (s0 * 4n) / 10n,
    start: now, expiry: now + 8n, validUntil: now + 60n, ...over,
  });
  const buy = (q: Quote, signer = buyer, usdc = buyerUsdc, sigKey = oracle, msg?: Uint8Array) => {
    const m = msg ?? quoteMessage(q);
    const tx = new Transaction().add(ed25519Ix(sigKey.publicKey, m, nacl.sign.detached(m, sigKey.secretKey)), buyPolicyIx(q, usdc));
    return sendAndConfirmTransaction(c, tx, [signer]);
  };

  // 1. honest purchase
  const q = mk();
  await expect("buy a $1,000 BONK floor for $25", () => buy(q), false);
  const pol = decodePolicy((await c.getAccountInfo(policyPda(q.policyId)))!.data);
  console.log("     reserved max payout", Number(pol.maxPayout) / 1e6, "USDC");

  // 2. attacks on buying
  const forger = Keypair.generate();
  await expect("quote signed by someone else", () => buy(mk(), buyer, buyerUsdc, forger), "WrongOracle");
  const cheap = mk();
  await expect("edit the premium after signing", () => buy({ ...cheap, premium: 1n }, buyer, buyerUsdc, oracle, quoteMessage(cheap)), "BadSignature");
  await expect("use someone else's quote", () => {
    const q2 = mk();
    const m = quoteMessage(q2);
    const ix = buyPolicyIx(q2, thiefUsdc);
    ix.keys[0] = { pubkey: thief.publicKey, isSigner: true, isWritable: true };
    const tx = new Transaction().add(ed25519Ix(oracle.publicKey, m, nacl.sign.detached(m, oracle.secretKey)), ix);
    return sendAndConfirmTransaction(c, tx, [thief]);
  }, "WrongBuyer");
  await expect("stale quote", () => buy(mk({ validUntil: now - 5n })), "QuoteExpired");
  await expect("cover bigger than the vault allows", () => buy(mk({ cover: 10n ** 12n })), "VaultFull");
  await expect("buy without the signature instruction", () => sendAndConfirmTransaction(c, new Transaction().add(buyPolicyIx(mk(), buyerUsdc)), [buyer]), "MissingSignature");
  await expect("reuse a policy id", () => buy(q), "already in use");

  // 3. LP can't pull money that backs open cover
  const admin = load("deployer.json");
  const lp = decodeLp((await c.getAccountInfo(lpPda(admin.publicKey)))!.data);
  const adminUsdc = (await getOrCreateAssociatedTokenAccount(c, admin, cfg.usdcMint, admin.publicKey)).address;
  await expect("LP withdraws everything while cover is open", () => sendAndConfirmTransaction(c, new Transaction().add(withdrawIx(admin.publicKey, adminUsdc, lp.shares)), [admin]), "CapitalLocked");

  // 4. settlement
  const settle = (price: bigint, sigKey = oracle, policy = policyPda(q.policyId), signedPrice = price) => {
    const m = settleMessage(policy, BONK, signedPrice, q.expiry);
    const tx = new Transaction().add(ed25519Ix(sigKey.publicKey, m, nacl.sign.detached(m, sigKey.secretKey)), settlePolicyIx(thief.publicKey, policy, buyerUsdc, price));
    return sendAndConfirmTransaction(c, tx, [thief]);
  };
  await expect("settle before expiry", () => settle((s0 * 5n) / 10n), "NotExpired");
  await sleep(11_000);
  await expect("settle with a forged price", () => settle(1n, forger), "WrongOracle");
  await expect("settle with a price the oracle didn't sign", () => settle(1n, oracle, policyPda(q.policyId), (s0 * 5n) / 10n), "BadSignature");
  const before = (await getAccount(c, buyerUsdc)).amount;
  await expect("settle at -50% (anyone can crank; payout goes to the owner)", () => settle((s0 * 5n) / 10n), false);
  const after = (await getAccount(c, buyerUsdc)).amount;
  console.log("     payout", Number(after - before) / 1e6, "USDC (expected 300: floor -20% to -50% on $1,000)");
  if (after - before === 300_000_000n) pass++; else { fail++; console.log("FAIL payout amount"); }
  await expect("settle twice", () => settle((s0 * 5n) / 10n), "AlreadySettled");

  // 5. protection index
  await expect("oracle publishes the BONK protection index", () => sendAndConfirmTransaction(c, new Transaction().add(publishIndexIx(oracle.publicKey, BONK, s0, [20, 20, 20, 339, 68, 20], [290, 20, 0, 3360, 1020, 280])), [oracle]), false);
  const ix = decodeIndex((await c.getAccountInfo(indexPda(BONK)))!.data);
  console.log("     index rates (bps)", ix.ratesBps.join(","));
  await expect("someone else publishes an index", () => sendAndConfirmTransaction(c, new Transaction().add(publishIndexIx(thief.publicKey, BONK, s0, [1, 1, 1, 1, 1, 1], [0, 0, 0, 0, 0, 0])), [thief]), "WrongOracle");

  const end = decodeConfig((await c.getAccountInfo(configPda()))!.data);
  console.log("vault: sold", Number(end.policiesSold), "premiums", Number(end.premiumsEarned) / 1e6, "claims", Number(end.claimsPaid) / 1e6, "reserved", Number(end.reserved) / 1e6);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
