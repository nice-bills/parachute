import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { connection, sendAsOracle } from "./chain";
import { oracle } from "./oracle";
import { signQuote } from "./signQuote";
import { settlePolicy } from "./settle";
import { coinByMint } from "../coingecko";
import { PROGRAM_ID, PLAN_DISC, decodePlan, planEscrowPda, ed25519Ix, renewPlanIx, Plan } from "../onchain";

export type PlanView = {
  address: string; owner: string; mint: string; cover: number; floorPct: number; tenorDays: number;
  maxPremium: number; budget: number; spent: number; left: number; periods: number; currentExpiry: number;
  lastPolicy: string | null; status: "covered" | "renewing" | "out of budget";
};

async function readPlans(owner?: PublicKey) {
  const filters = [{ memcmp: { offset: 0, bytes: bs58.encode(PLAN_DISC()) } }];
  if (owner) filters.push({ memcmp: { offset: 8, bytes: owner.toBase58() } });
  const accs = await connection.getProgramAccounts(PROGRAM_ID, { filters });
  return Promise.all(
    accs.map(async ({ pubkey, account }) => {
      const p = decodePlan(account.data);
      const bal = await connection.getTokenAccountBalance(planEscrowPda(pubkey)).catch(() => null);
      return { key: pubkey, p, left: bal ? Number(bal.value.amount) : 0 };
    }),
  );
}

function view(key: PublicKey, p: Plan, left: number): PlanView {
  const now = Date.now() / 1000;
  const covered = Number(p.currentExpiry) > now;
  return {
    address: key.toBase58(), owner: p.owner.toBase58(), mint: p.coveredMint.toBase58(), cover: Number(p.cover) / 1e6,
    floorPct: Math.round((10_000 - p.floorBps) / 100), tenorDays: Math.round(Number(p.tenorSecs) / 86_400),
    maxPremium: Number(p.maxPremium) / 1e6, budget: Number(p.budget) / 1e6, spent: Number(p.spent) / 1e6, left: left / 1e6,
    periods: p.periods, currentExpiry: Number(p.currentExpiry),
    lastPolicy: p.periods ? p.lastPolicy.toBase58() : null,
    status: covered ? "covered" : left >= Number(p.maxPremium) ? "renewing" : "out of budget",
  };
}

export async function plansOf(owner?: PublicKey) {
  return (await readPlans(owner)).map(({ key, p, left }) => view(key, p, left));
}

/** Buy a plan's next cover: price it fresh from CoinGecko for the plan's owner, sign it, and
 *  send it paid by the oracle key. The program checks it matches the plan and its price cap. */
export async function renewOne(key: PublicKey, p: Plan, left: number) {
  // Settle the cover that just ended first, so it pays out (if due) before the next one starts.
  if (p.periods) await settlePolicy(p.lastPolicy).catch(() => undefined);
  const coin = (await coinByMint(p.coveredMint.toBase58()))?.id ?? p.coveredMint.toBase58();
  const s = await signQuote({
    coin,
    tenor: Math.round(Number(p.tenorSecs) / 86_400),
    floorPct: Math.round((10_000 - p.floorBps) / 100),
    coverUsd: Number(p.cover) / 1e6,
    buyer: p.owner.toBase58(),
  });
  if (s.quote.premium > p.maxPremium) throw new Error(`This period costs ${Number(s.quote.premium) / 1e6} USDC, above the plan's cap.`);
  if (BigInt(left) < s.quote.premium) throw new Error("The plan's budget has run out.");
  return sendAsOracle([ed25519Ix(oracle().publicKey, s.message, s.signature), renewPlanIx(oracle().publicKey, key, s.quote)]);
}

type RenewResult = { renewed: string[]; skipped: { plan: string; why: string }[] };
const FAIL_BACKOFF_MS = 30 * 60_000;
const planFailedAt = new Map<string, number>();

let lastRun = 0;
let lastResult: RenewResult | null = null;
let inFlight: Promise<RenewResult> | null = null;

/** Renew every plan whose cover has ended. Runs at most once a minute; callers share the run. */
export function renewDue(): Promise<RenewResult> {
  if (inFlight) return inFlight;
  if (lastResult && Date.now() - lastRun < 60_000) return Promise.resolve(lastResult);
  inFlight = (async () => {
    const nowMs = Date.now();
    for (const [k, ts] of planFailedAt) if (nowMs - ts >= FAIL_BACKOFF_MS) planFailedAt.delete(k);
    const renewed: string[] = [];
    const skipped: { plan: string; why: string }[] = [];
    const now = nowMs / 1000;
    const due = (await readPlans()).filter(({ key, p, left }) => {
      if (Number(p.currentExpiry) > now || left < Number(p.maxPremium) / 4) return false;
      const prevFail = planFailedAt.get(key.toBase58());
      return !prevFail || nowMs - prevFail >= FAIL_BACKOFF_MS;
    });
    for (const { key, p, left } of due.slice(0, 5)) {
      const addr = key.toBase58();
      try {
        renewed.push(await renewOne(key, p, left));
        planFailedAt.delete(addr);
      } catch (e) {
        planFailedAt.set(addr, Date.now());
        const why = (e as Error).message;
        console.warn(`plan renew ${addr}:`, why);
        skipped.push({ plan: addr, why });
      }
    }
    const res = { renewed, skipped };
    lastRun = Date.now();
    lastResult = res;
    return res;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
