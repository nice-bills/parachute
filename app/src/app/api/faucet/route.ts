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
const last = new Map<string, number>();
export async function POST(req: Request) {
  try {
    const { owner, token } = (await req.json()) as { owner: string; token?: string };
    const who = new PublicKey(owner);
    const slot = `${owner}:${token ?? "USDC"}`;
    const prev = last.get(slot) ?? 0;
    if (Date.now() - prev < 60_000) throw new Error("One faucet request a minute, please.");
    last.set(slot, Date.now());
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
    const bal = await connection.getBalance(who);
    if (bal < 0.01 * LAMPORTS_PER_SOL)
      ixs.push(SystemProgram.transfer({ fromPubkey: oracle().publicKey, toPubkey: who, lamports: 0.02 * LAMPORTS_PER_SOL }));
    const sig = await sendAsOracle(ixs);
    return NextResponse.json({ signature: sig, usdc: 1000, sol: bal < 0.01 * LAMPORTS_PER_SOL ? 0.02 : 0 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

// About $1,000 worth of a devnet test token to borrow against, at the real coin's CoinGecko price.
async function giveTestToken(who: PublicKey, sym: string) {
  const t = tokenFor(sym);
  const mint = new PublicKey(t.mint);
  const price = (await coinDetail(t.coingeckoId)).price;
  const tokens = Math.round(1000 / price);
  const amount = BigInt(tokens) * 10n ** BigInt(t.decimals);
  const me = oracle().publicKey;
  const ata = getAssociatedTokenAddressSync(mint, who);
  const isMinter = (await getMint(connection, mint)).mintAuthority?.equals(me);
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(me, ata, who, mint),
    isMinter ? createMintToInstruction(mint, ata, me, amount) : createTransferInstruction(getAssociatedTokenAddressSync(mint, me), ata, me, amount),
  ];
  const bal = await connection.getBalance(who);
  if (bal < 0.01 * LAMPORTS_PER_SOL) ixs.push(SystemProgram.transfer({ fromPubkey: me, toPubkey: who, lamports: 0.02 * LAMPORTS_PER_SOL }));
  const sig = await sendAsOracle(ixs);
  return { signature: sig, token: t.symbol, amount: tokens, usd: tokens * price };
}
