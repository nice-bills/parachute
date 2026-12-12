"use client";
// Wallet start: read what the connected wallet holds on Solana mainnet (balances are
// public), and ask the server which of those Parachute can cover and what they're worth.
import { Connection, PublicKey } from "@solana/web3.js";

const MAINNET = process.env.NEXT_PUBLIC_MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
const PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];

export type Holding = { id: string; mint: string; symbol: string; name: string; image?: string; amount: number; usd: number; listed: boolean };

export async function walletHoldings(owner: PublicKey): Promise<Holding[]> {
  const c = new Connection(MAINNET, "confirmed");
  const held: { mint: string; amount: number }[] = [];
  const lamports = await c.getBalance(owner).catch(() => 0);
  if (lamports > 0) held.push({ mint: "So11111111111111111111111111111111111111112", amount: lamports / 1e9 });
  for (const programId of PROGRAMS) {
    const r = await c.getParsedTokenAccountsByOwner(owner, { programId: new PublicKey(programId) }).catch(() => null);
    for (const a of r?.value ?? []) {
      const info = a.account.data.parsed?.info;
      const amount = Number(info?.tokenAmount?.uiAmount ?? 0);
      if (info?.mint && amount > 0) held.push({ mint: info.mint, amount });
    }
  }
  if (!held.length) return [];
  const res = await fetch("/api/holdings", { method: "POST", body: JSON.stringify({ held }) }).then((r) => r.json());
  return (res.holdings ?? []) as Holding[];
}

export const fmtAmount = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(n < 10 ? 2 : 0);
