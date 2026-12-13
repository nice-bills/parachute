// Auto-renew check on a local test validator: start a plan with its first cover, refuse an
// early or off-terms renewal, then stop it and get the rest of the budget back.
// Run: solana-test-validator --bpf-program <program id> parachute.so --reset, then
//      RPC=http://127.0.0.1:8899 npx tsx scripts/plan-local.ts
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo, getAccount } from "@solana/spl-token";
import nacl from "tweetnacl";
import { sendIxs } from "../src/lib/send";
import {
  initializeIx, initBookIx, depositIx, createPlanIx, renewPlanIx, stopPlanIx, planPda, planEscrowPda, decodePlan, decodePolicy,
  policyPda, quoteMessage, ed25519Ix, priceToU128, Quote,
} from "../src/lib/onchain";

const c = new Connection(process.env.RPC ?? "http://127.0.0.1:8899", "confirmed");
const ok = (name: string, v: boolean) => console.log(v ? "PASS" : "FAIL", name);

async function expectFail(name: string, p: Promise<unknown>, want: string) {
  try {
    await p;
    ok(`${name} (it went through)`, false);
  } catch (e) {
    const s = String((e as Error).message) + JSON.stringify((e as { logs?: string[] }).logs ?? "");
    ok(`${name}: refused`, s.includes(want));
    if (!s.includes(want)) console.log("   got:", s.slice(0, 400));
  }
}

(async () => {
  const admin = Keypair.generate(), oracle = Keypair.generate(), user = Keypair.generate(), stranger = Keypair.generate();
  for (const k of [admin, user, stranger]) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 10 * LAMPORTS_PER_SOL));
  const usdc = await createMint(c, admin, admin.publicKey, null, 6);
  const adminUsdc = (await getOrCreateAssociatedTokenAccount(c, admin, usdc, admin.publicKey)).address;
  const userUsdc = (await getOrCreateAssociatedTokenAccount(c, admin, usdc, user.publicKey)).address;
  await mintTo(c, admin, usdc, adminUsdc, admin, 100_000_000_000n);
  await mintTo(c, admin, usdc, userUsdc, admin, 1_000_000_000n);
  await sendIxs(c, [initializeIx(admin.publicKey, usdc, oracle.publicKey, 5000), initBookIx(admin.publicKey)], [admin]);
  await sendIxs(c, [depositIx(admin.publicKey, adminUsdc, 50_000_000_000n)], [admin]);

  const mint = Keypair.generate().publicKey; // the token being covered; only its address matters
  const now = BigInt(Math.floor(Date.now() / 1000)) - 5n;
  const s0 = priceToU128(2);
  const quote = (o: Partial<Quote> = {}): Quote => {
    const id = new BigUint64Array(1);
    crypto.getRandomValues(id);
    return {
      policyId: id[0], buyer: user.publicKey, coveredMint: mint, cover: 1_000_000_000n, premium: 20_000_000n, s0,
      floor: (s0 * 9000n) / 10000n, limit: (s0 * 6000n) / 10000n, start: now, expiry: now + 7n * 86_400n, validUntil: now + 90n, ...o,
    };
  };
  const signed = (q: Quote, by = oracle) => ed25519Ix(by.publicKey, quoteMessage(q), nacl.sign.detached(quoteMessage(q), by.secretKey));
  const terms = { planId: 1n, coveredMint: mint, cover: 1_000_000_000n, floorBps: 9000, tenorDays: 7, maxPremium: 25_000_000n, budget: 100_000_000n };
  const plan = planPda(user.publicKey, 1n);

  const q1 = quote();
  await sendIxs(c, [createPlanIx(user.publicKey, terms, usdc, userUsdc), signed(q1), renewPlanIx(user.publicKey, plan, q1)], [user]);
  let p = decodePlan((await c.getAccountInfo(plan))!.data);
  const pol = decodePolicy((await c.getAccountInfo(policyPda(q1.policyId)))!.data);
  ok("plan started and first cover bought", p.periods === 1 && p.spent === 20_000_000n && pol.owner.equals(user.publicKey));
  ok("budget left in the plan is 80", (await getAccount(c, planEscrowPda(plan))).amount === 80_000_000n);

  const q2 = quote();
  await expectFail("renew before the cover ends", sendIxs(c, [signed(q2), renewPlanIx(stranger.publicKey, plan, q2)], [stranger]), "PlanNotDue");

  // Make a second plan whose first cover is due now (no cover yet), to try the term checks.
  const plan2 = planPda(user.publicKey, 2n);
  await sendIxs(c, [createPlanIx(user.publicKey, { ...terms, planId: 2n }, usdc, userUsdc)], [user]);
  const dear = quote({ premium: 30_000_000n });
  await expectFail("renew above the most per period", sendIxs(c, [signed(dear), renewPlanIx(stranger.publicKey, plan2, dear)], [stranger]), "PlanTooDear");
  const lower = quote({ floor: (s0 * 8000n) / 10000n, limit: (s0 * 5000n) / 10000n });
  await expectFail("renew with another floor", sendIxs(c, [signed(lower), renewPlanIx(stranger.publicKey, plan2, lower)], [stranger]), "PlanTerms");
  const short = quote({ expiry: now + 1n * 86_400n });
  await expectFail("renew with another length", sendIxs(c, [signed(short), renewPlanIx(stranger.publicKey, plan2, short)], [stranger]), "PlanTerms");
  const other = quote({ buyer: stranger.publicKey });
  await expectFail("renew a quote made for someone else", sendIxs(c, [signed(other), renewPlanIx(stranger.publicKey, plan2, other)], [stranger]), "WrongBuyer");
  const fake = quote();
  await expectFail("renew with a price the oracle didn't sign", sendIxs(c, [signed(fake, stranger), renewPlanIx(stranger.publicKey, plan2, fake)], [stranger]), "WrongOracle");
  const good = quote();
  await sendIxs(c, [signed(good), renewPlanIx(stranger.publicKey, plan2, good)], [stranger]);
  p = decodePlan((await c.getAccountInfo(plan2))!.data);
  const pol2 = decodePolicy((await c.getAccountInfo(policyPda(good.policyId)))!.data);
  ok("anyone can send a due renewal, and the cover is the owner's", p.periods === 1 && pol2.owner.equals(user.publicKey));

  await expectFail("a stranger stops the plan", sendIxs(c, [stopPlanIx(stranger.publicKey, plan, userUsdc)], [stranger]), "Error");
  const before = (await getAccount(c, userUsdc)).amount;
  await sendIxs(c, [stopPlanIx(user.publicKey, plan, userUsdc)], [user]);
  const after = (await getAccount(c, userUsdc)).amount;
  ok("stop returns the 80 left", after - before === 80_000_000n);
  ok("plan and its account are closed", !(await c.getAccountInfo(plan)) && !(await c.getAccountInfo(planEscrowPda(plan))));
  ok("the running cover keeps going", decodePolicy((await c.getAccountInfo(policyPda(q1.policyId)))!.data).status === 0);
})();
