// Devnet test of the no-claim discount, end to end, with a throwaway wallet:
// 1. buy a $60 SOL cover that ends in 90 seconds (signed here with the oracle key, test only),
// 2. let it end, ask the app for the wallet's streak (which settles it: SOL won't fall 30% in 6 hours),
// 3. ask the app for a real quote and check the premium is 5% lower.
//   ORACLE_KEYPAIR_PATH=../.keys/oracle.json APP=http://localhost:3000 npx tsx scripts/streak-test.ts
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import nacl from "tweetnacl";
import { buyPolicyIx, ed25519Ix, policyPda, priceToU128, quoteMessage, Quote } from "../src/lib/onchain";
import { sendIxs } from "../src/lib/send";

const APP = process.env.APP ?? "http://localhost:3000";
const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, f), "utf8"))));
const deployer = load("deployer.json");
const oracle = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ORACLE_KEYPAIR_PATH!, "utf8"))));
const c = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = (u: string, body?: unknown) =>
  fetch(`${APP}${u}`, body ? { method: "POST", body: JSON.stringify(body) } : undefined).then((r) => r.json());

(async () => {
  const buyer = Keypair.generate();
  fs.writeFileSync(path.join(keys, "streak-test.json"), JSON.stringify(Array.from(buyer.secretKey)));
  console.log("wallet", buyer.publicKey.toBase58());
  await sendIxs(c, [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: buyer.publicKey, lamports: 0.03 * LAMPORTS_PER_SOL })], [deployer]);
  const v = await get("/api/vault");
  const mint = new PublicKey(v.usdcMint);
  const ata = getAssociatedTokenAddressSync(mint, buyer.publicKey);
  console.log("faucet", (await get("/api/faucet", { owner: buyer.publicKey.toBase58() })).signature ?? "ok");

  const before = await get("/api/quote", { coin: "solana", tenor: 7, layer: 0, coverUsd: 500, buyer: buyer.publicKey.toBase58() });
  console.log("before: premium on $500", Number(before.quote.premium) / 1e6, "streak", before.streak);

  const sol = await get("/api/token?q=solana");
  const s0 = priceToU128(sol.coin.price);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const id = new BigUint64Array(1);
  crypto.getRandomValues(id);
  const q: Quote = {
    policyId: id[0], buyer: buyer.publicKey, coveredMint: new PublicKey(sol.coin.mint), cover: 60_000_000n, premium: 120_000n,
    s0, floor: (s0 * 7000n) / 10000n, limit: (s0 * 2000n) / 10000n, start: now, expiry: now + 90n, validUntil: now + 60n,
  };
  const msg = quoteMessage(q);
  const sig = await sendIxs(
    c,
    [createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, ata, buyer.publicKey, mint), ed25519Ix(oracle.publicKey, msg, nacl.sign.detached(msg, oracle.secretKey)), buyPolicyIx(q, ata)],
    [buyer],
  );
  console.log("bought 90-second cover", policyPda(q.policyId).toBase58(), sig);
  await sleep(100_000);

  console.log("streak (settles first)", await get(`/api/streak?wallet=${buyer.publicKey.toBase58()}`));
  const after = await get("/api/quote", { coin: "solana", tenor: 7, layer: 0, coverUsd: 500, buyer: buyer.publicKey.toBase58() });
  console.log("after: premium on $500", Number(after.quote.premium) / 1e6, "rate", after.pricing.rate, "streak", after.streak);
  console.log("discount applied to $", Math.min(500, after.streak.upToUsd), "expected premium", (after.pricing.rate * 500 - after.pricing.rate * Math.min(500, after.streak.upToUsd) * after.streak.discount).toFixed(6));
})();
