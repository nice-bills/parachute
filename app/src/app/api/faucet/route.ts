import { NextResponse } from "next/server";
import { PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
} from "@solana/spl-token";
import { connection, sendAsOracle, usdcMint } from "@/lib/server/chain";
import { oracle } from "@/lib/server/oracle";

export const runtime = "nodejs";

// Devnet only: mint 1,000 test USDC to a wallet, and top it up with a little test SOL
// for fees if it has none. Test USDC has no value; the oracle key is its mint authority.
const last = new Map<string, number>();
export async function POST(req: Request) {
  try {
    const { owner } = (await req.json()) as { owner: string };
    const who = new PublicKey(owner);
    const prev = last.get(owner) ?? 0;
    if (Date.now() - prev < 60_000) throw new Error("One faucet request a minute, please.");
    last.set(owner, Date.now());
    const mint = await usdcMint();
    const ata = getAssociatedTokenAddressSync(mint, who);
    const ixs = [
      createAssociatedTokenAccountIdempotentInstruction(oracle().publicKey, ata, who, mint),
      createMintToInstruction(mint, ata, oracle().publicKey, 1_000_000_000n),
    ];
    const bal = await connection.getBalance(who);
    if (bal < 0.01 * LAMPORTS_PER_SOL)
      ixs.push(SystemProgram.transfer({ fromPubkey: oracle().publicKey, toPubkey: who, lamports: 0.02 * LAMPORTS_PER_SOL }));
    const sig = await sendAsOracle(ixs);
    return NextResponse.json({ signature: sig, usdc: 1000, sol: bal < 0.01 * LAMPORTS_PER_SOL ? 0.02 : 0 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
