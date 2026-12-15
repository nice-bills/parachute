import { NextResponse } from "next/server";
import { PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  createTransferInstruction,
  getMint,
} from "@solana/spl-token";
import { connection, sendAsOracle, usdcMint } from "@/lib/server/chain";
import { oracle } from "@/lib/server/oracle";
import { tokenFor } from "@/lib/server/loans";
import { coinDetail } from "@/lib/coingecko";


// Devnet only: mint 1,000 test USDC to a wallet, and top it up with a little test SOL
// for fees if it has none. Test USDC has no value; the oracle key is its mint authority.
const WALLET_COOLDOWN_MS = 60_000;
const WINDOW_MS = 10 * 60_000;
const MAX_PER_IP = 6;
const MAX_GLOBAL = 30;
const MAX_MAP_SIZE = 1000;
const MIN_ORACLE_SOL = 0.25 * LAMPORTS_PER_SOL;

const last = new Map<string, number>();
const ipHits = new Map<string, number[]>();
const globalHits: number[] = [];

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

function pruneMap<V>(m: Map<string, V>, isExpired: (v: V) => boolean) {
  if (m.size < MAX_MAP_SIZE) return;
  for (const [k, v] of m) if (isExpired(v)) m.delete(k);
  while (m.size >= MAX_MAP_SIZE) {
    const oldest = m.keys().next().value;
    if (oldest === undefined) break;
    m.delete(oldest);
  }
}

function checkRateLimits(req: Request, slot: string) {
  const now = Date.now();
  const prev = last.get(slot) ?? 0;
  if (now - prev < WALLET_COOLDOWN_MS) throw new Error("One faucet request a minute, please.");

  // Global sliding window
  while (globalHits.length && now - globalHits[0] >= WINDOW_MS) globalHits.shift();
  if (globalHits.length >= MAX_GLOBAL) throw new Error("Faucet is busy. Please try again in a few minutes.");

  // Per-IP sliding window
  const ip = clientIp(req);
  const recent = (ipHits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_IP) throw new Error("Too many faucet requests from this address. Try again shortly.");

  pruneMap(last, (ts) => now - ts >= WALLET_COOLDOWN_MS);
  last.delete(slot);
  last.set(slot, now);

  recent.push(now);
  pruneMap(ipHits, (arr) => arr.every((t) => now - t >= WINDOW_MS));
  ipHits.delete(ip);
  ipHits.set(ip, recent);

  globalHits.push(now);
}

async function canTopUpSol(me: PublicKey, who: PublicKey): Promise<boolean> {
  const [bal, oracleBal] = await Promise.all([connection.getBalance(who), connection.getBalance(me)]);
  return bal < 0.01 * LAMPORTS_PER_SOL && oracleBal >= MIN_ORACLE_SOL;
}

export async function POST(req: Request) {
  try {
    const { owner, token } = (await req.json()) as { owner: string; token?: string };
    const who = new PublicKey(owner);
    const slot = `${who.toBase58()}:${token ?? "USDC"}`;
    checkRateLimits(req, slot);
    if (token) return NextResponse.json(await giveTestToken(who, token));
    const mint = await usdcMint();
    const ata = getAssociatedTokenAddressSync(mint, who);
    const me = oracle().publicKey;
    // The signer mints when it holds the mint authority; otherwise it pays out of its own stock.
    const isMinter = (await getMint(connection, mint)).mintAuthority?.equals(me);
    const ixs = [
      createAssociatedTokenAccountIdempotentInstruction(me, ata, who, mint),
      isMinter
        ? createMintToInstruction(mint, ata, me, 1_000_000_000n)
        : createTransferInstruction(getAssociatedTokenAddressSync(mint, me), ata, me, 1_000_000_000n),
    ];
    const topUp = await canTopUpSol(me, who);
    if (topUp) ixs.push(SystemProgram.transfer({ fromPubkey: me, toPubkey: who, lamports: 0.02 * LAMPORTS_PER_SOL }));
    const sig = await sendAsOracle(ixs);
    return NextResponse.json({ signature: sig, usdc: 1000, sol: topUp ? 0.02 : 0 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

// About $1,000 worth of a devnet test token to borrow against, at the real coin's CoinGecko price.
async function giveTestToken(who: PublicKey, sym: string) {
  const t = tokenFor(sym);
  const mint = new PublicKey(t.mint);
  const price = (await coinDetail(t.coingeckoId)).price;
  if (!(price > 0)) throw new Error(`No live price for ${t.symbol} right now.`);
  const tokens = Math.max(1, Math.round(1000 / price));
  const amount = BigInt(tokens) * 10n ** BigInt(t.decimals);
  const me = oracle().publicKey;
  const ata = getAssociatedTokenAddressSync(mint, who);
  const isMinter = (await getMint(connection, mint)).mintAuthority?.equals(me);
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(me, ata, who, mint),
    isMinter ? createMintToInstruction(mint, ata, me, amount) : createTransferInstruction(getAssociatedTokenAddressSync(mint, me), ata, me, amount),
  ];
  const topUp = await canTopUpSol(me, who);
  if (topUp) ixs.push(SystemProgram.transfer({ fromPubkey: me, toPubkey: who, lamports: 0.02 * LAMPORTS_PER_SOL }));
  const sig = await sendAsOracle(ixs);
  return { signature: sig, token: t.symbol, amount: tokens, usd: tokens * price, sol: topUp ? 0.02 : 0 };
}
