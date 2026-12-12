// Devnet end-to-end of a first-time phone buy, with a fresh wallet standing in for Phantom:
// 1. a wallet with no SOL and no test USDC asks for a quote: the page's pre-check names the problem,
// 2. the faucet sends test USDC and SOL, the pre-check passes,
// 3. the "wallet" signs (signTransaction), the page sends it and it confirms.
// Uses the local app (APP) for quotes and the faucet, so config.oracle must match the local signer.
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { buyIxs, explainFailure, walletFunds, SignedQuote } from "../src/lib/client";
import { policyPda } from "../src/lib/onchain";

const APP = process.env.APP ?? "http://localhost:3000";
const COOKIE = process.env.COOKIE ?? "";
const c = new Connection("https://api.devnet.solana.com", "confirmed");
const post = (u: string, b: unknown) =>
  fetch(`${APP}${u}`, { method: "POST", headers: { cookie: COOKIE }, body: JSON.stringify(b) }).then((r) => r.json());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function precheck(buyer: PublicKey, sq: SignedQuote, mint: PublicKey) {
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: buyer, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }), ...buyIxs(sq, mint));
  const sim = await c.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, commitment: "confirmed" });
  return { tx, blockhash, lastValidBlockHeight, err: sim.value.err, why: sim.value.err ? explainFailure(sim.value.logs, sim.value.err) : null, logs: sim.value.logs };
}

(async () => {
  const buyer = Keypair.generate();
  const v = await fetch(`${APP}/api/vault`, { headers: { cookie: COOKIE } }).then((r) => r.json());
  const mint = new PublicKey(v.usdcMint);
  const quote = () => post("/api/quote", { coin: "bonk", tenor: 7, floorPct: 10, coverUsd: 1000, buyer: buyer.publicKey.toBase58() }) as Promise<SignedQuote & { error?: string }>;
  console.log("fresh wallet", buyer.publicKey.toBase58(), await walletFunds(c, buyer.publicKey, mint));

  let sq = await quote();
  if (sq.error) throw new Error(sq.error);
  console.log("quote premium $", Number(sq.quote.premium) / 1e6);
  const a = await precheck(buyer.publicKey, sq, mint);
  console.log("1. empty wallet pre-check:", a.err ? `fails -> "${a.why}"` : "passes?!");
  if (a.logs) console.log("   program log:", a.logs.filter((l) => /Error|insufficient|failed/i.test(l)).slice(0, 2).join(" | ") || "(none)");

  console.log("2. faucet:", JSON.stringify(await post("/api/faucet", { owner: buyer.publicKey.toBase58() })));
  await sleep(2000);
  console.log("   funds now", await walletFunds(c, buyer.publicKey, mint));

  sq = await quote();
  const b = await precheck(buyer.publicKey, sq, mint);
  console.log("   pre-check:", b.err ? `fails -> "${b.why}" ${JSON.stringify(b.logs?.slice(-4))}` : "passes");
  if (b.err) process.exit(1);

  // "Phantom" signs only; the page sends the signed bytes itself.
  b.tx.partialSign(buyer);
  const signed = b.tx.serialize();
  const sig = await c.sendRawTransaction(signed, { maxRetries: 5 });
  await c.confirmTransaction({ signature: sig, blockhash: b.blockhash, lastValidBlockHeight: b.lastValidBlockHeight }, "confirmed");
  const pol = await c.getAccountInfo(policyPda(BigInt(sq.quote.policyId)));
  console.log("3. bought:", sig, "policy", policyPda(BigInt(sq.quote.policyId)).toBase58(), "exists:", !!pol);
  console.log("   funds after", await walletFunds(c, buyer.publicKey, mint));
})().catch((e) => { console.error("FAILED", e.message ?? e); process.exit(1); });
