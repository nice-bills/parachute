// Devnet end-to-end of creator-backed floors, through the live site:
// a creator starts an offer, a fresh wallet claims a free floor, a second claim is refused,
// and the creator can't take the money back while the offer is open.
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { backIxs, claimBackedIxs, closeBackingIxs, explainFailure, walletFunds, SignedQuote } from "../src/lib/client";
import { policyPda, decodePolicy, backedClaimPda } from "../src/lib/onchain";

const APP = process.env.APP ?? "http://localhost:3000";
const COOKIE = process.env.COOKIE ?? "";
const c = new Connection("https://api.devnet.solana.com", "confirmed");
const H = { cookie: COOKIE };
const post = (u: string, b: unknown) => fetch(`${APP}${u}`, { method: "POST", headers: H, body: JSON.stringify(b) }).then((r) => r.json());
const get = (u: string) => fetch(`${APP}${u}`, { headers: H }).then((r) => r.json());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tx(payer: Keypair, ixs: TransactionInstruction[], send = true) {
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  const t = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
  t.sign(payer);
  const sim = await c.simulateTransaction(t);
  if (sim.value.err) return { ok: false as const, why: explainFailure(sim.value.logs, sim.value.err), logs: sim.value.logs };
  if (!send) return { ok: true as const, sig: "" };
  const sig = await c.sendRawTransaction(t.serialize(), { maxRetries: 5 });
  await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return { ok: true as const, sig };
}
const must = <T extends { ok: boolean }>(r: T, what: string) => {
  if (!r.ok) { console.log(what, "FAILED", JSON.stringify(r).slice(0, 1500)); process.exit(1); }
  return r;
};

(async () => {
  const v = await get("/api/vault");
  const usdc = new PublicKey(v.usdcMint);
  const creator = Keypair.generate(), alice = Keypair.generate();
  console.log("faucet creator:", JSON.stringify(await post("/api/faucet", { owner: creator.publicKey.toBase58() })).slice(0, 160));
  console.log("faucet alice:", JSON.stringify(await post("/api/faucet", { owner: alice.publicKey.toBase58() })).slice(0, 160));
  await sleep(3000);
  console.log("creator funds", await walletFunds(c, creator.publicKey, usdc));

  // 1. The creator sees the price and starts an offer for 3 buyers, $25 each, 20% floor, 1 day.
  const cover = 25, floorPct = 20, tenor = 1;
  const pq = await post("/api/quote", { coin: "bonk", tenor, floorPct, coverUsd: cover, buyer: creator.publicKey.toBase58() });
  if (pq.error) throw new Error(pq.error);
  const per = pq.pricing.rate * cover;
  const maxPremium = BigInt(Math.ceil(per * 1.3 * 100) * 10_000);
  const budget = maxPremium * 3n;
  console.log(`1. one floor costs $${per.toFixed(4)}; max per buyer ${Number(maxPremium) / 1e6}; budget ${Number(budget) / 1e6}`);
  const { backing, ixs } = backIxs(creator.publicKey, usdc, { coveredMint: new PublicKey(pq.coin.mint), coverUsd: cover, floorPct, tenorDays: tenor, maxPremium, openDays: 1, budget });
  const r1 = must(await tx(creator, ixs), "start offer");
  console.log("   offer started", backing.toBase58(), r1.sig);
  await sleep(2000);
  const b0 = await get(`/api/backings?id=${backing.toBase58()}&wallet=${alice.publicKey.toBase58()}`);
  console.log("   site shows:", JSON.stringify(b0.backing ?? b0));

  // 2. Alice claims her free floor. She pays no USDC.
  const before = await walletFunds(c, alice.publicKey, usdc);
  const sq = (await post("/api/backings/claim", { backing: backing.toBase58(), buyer: alice.publicKey.toBase58() })) as SignedQuote & { error?: string };
  if (sq.error) throw new Error(sq.error);
  const r2 = must(await tx(alice, claimBackedIxs(sq, backing)), "claim");
  const pol = policyPda(BigInt(sq.quote.policyId));
  const p = decodePolicy((await c.getAccountInfo(pol))!.data);
  const after = await walletFunds(c, alice.publicKey, usdc);
  console.log("2. claimed", r2.sig, "policy", pol.toBase58(), "owner is alice:", p.owner.equals(alice.publicKey), "cover $", Number(p.cover) / 1e6,
    "| alice USDC", before.usdc, "->", after.usdc, "| claim record:", !!(await c.getAccountInfo(backedClaimPda(backing, alice.publicKey))));
  await sleep(2000);
  const b1 = await get(`/api/backings?id=${backing.toBase58()}&wallet=${alice.publicKey.toBase58()}`);
  console.log("   site shows:", JSON.stringify(b1.backing));

  // 3. A second claim from the same wallet is refused, by the site and by the program.
  console.log("3. site:", JSON.stringify(await post("/api/backings/claim", { backing: backing.toBase58(), buyer: alice.publicKey.toBase58() })));
  const again = await tx(alice, claimBackedIxs(sq, backing), false);
  console.log("   program:", again.ok ? "ALLOWED?!" : `refused -> "${again.why}"`);

  // 4. The creator can't take the money back while the offer is open.
  const cl = await tx(creator, closeBackingIxs(creator.publicKey, backing, usdc), false);
  console.log("4. close while open:", cl.ok ? "ALLOWED?!" : `refused -> "${cl.why}"`);

  // 5. Someone else can't take it either.
  const thief = await tx(alice, closeBackingIxs(alice.publicKey, backing, usdc), false);
  console.log("5. close by a stranger:", thief.ok ? "ALLOWED?!" : `refused -> "${thief.why}"`);

  const list = await get(`/api/backings`);
  console.log("6. list has it:", (list.backings ?? []).some((x: { address: string }) => x.address === backing.toBase58()), "count", list.backings?.length);
  console.log("page /back:", (await fetch(`${APP}/back?id=${backing.toBase58()}`, { headers: H })).status);
})().catch((e) => { console.error("FAILED", e.message ?? e); process.exit(1); });
