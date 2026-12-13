// Auto-renew on devnet against a running app: start a plan with its first cover from a
// signed quote, start a second plan with no cover so the server's keeper renews it, then
// stop both and get the rest back. The app's oracle key must be the one in the program config.
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { readFileSync } from "fs";
import { sendIxs } from "../src/lib/send";
import { planIxs, stopPlanIxs, SignedQuote } from "../src/lib/client";
import { createPlanIx, planPda } from "../src/lib/onchain";

const APP = process.env.APP ?? "http://localhost:3000";
const COOKIE = process.env.COOKIE ?? "";
const c = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const user = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync("../.keys/streak-test.json", "utf8"))));
const get = (u: string) => fetch(`${APP}${u}`, { headers: { cookie: COOKIE } }).then((r) => r.json());
const post = (u: string, body: unknown) =>
  fetch(`${APP}${u}`, { method: "POST", headers: { cookie: COOKIE, "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

(async () => {
  const usdc = new PublicKey((await get("/api/vault")).usdcMint);
  const ata = getAssociatedTokenAddressSync(usdc, user.publicKey);
  const bal = async () => Number((await c.getTokenAccountBalance(ata)).value.amount) / 1e6;
  console.log("user", user.publicKey.toBase58(), "USDC", await bal());

  const sq = (await post("/api/quote", { coin: "bonk", tenor: 1, floorPct: 10, coverUsd: 100, buyer: user.publicKey.toBase58() })) as SignedQuote & { error?: string };
  if (sq.error) throw new Error(sq.error);
  const premium = Number(sq.quote.premium) / 1e6;
  const maxPremium = BigInt(Math.ceil(premium * 1.25 * 1e6));
  const a = planIxs(sq, usdc, { floorPct: 10, tenorDays: 1, maxPremium, budget: maxPremium * 3n });
  console.log("start plan A (first cover $" + premium + ")", await sendIxs(c, a.ixs, [user]));

  // Plan B: budget in, no cover yet, so it is due now and the server should buy its first one.
  const idB = BigInt(Date.now());
  const planB = planPda(user.publicKey, idB);
  const mint = new PublicKey(sq.quote.coveredMint);
  console.log("start plan B (no cover yet)", await sendIxs(c, [
    createPlanIx(user.publicKey, { planId: idB, coveredMint: mint, cover: 100_000_000n, floorBps: 9000, tenorDays: 1, maxPremium, budget: maxPremium * 2n }, usdc, ata),
  ], [user]));
  const r = await get(`/api/plans?owner=${user.publicKey.toBase58()}`);
  for (const p of r.plans ?? [r]) console.log("  plan", JSON.stringify(p));

  const before = await bal();
  console.log("stop A", await sendIxs(c, stopPlanIxs(user.publicKey, a.plan, usdc), [user]));
  console.log("stop B", await sendIxs(c, stopPlanIxs(user.publicKey, planB, usdc), [user]));
  console.log("USDC back", ((await bal()) - before).toFixed(6));
  console.log("plans left", JSON.stringify((await get(`/api/plans?owner=${user.publicKey.toBase58()}`)).plans));
})();
