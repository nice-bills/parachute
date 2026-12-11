import { NextResponse, connection as dynamicRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { connection, readConfig } from "@/lib/server/chain";
import { decodeLp, lpPda } from "@/lib/onchain";

// One depositor's position: shares, what they're worth now, and how much they put in
// (net of withdrawals), read from the deposit and withdraw transactions on chain.
export async function GET(req: Request) {
  await dynamicRequest();
  try {
    const owner = new PublicKey(new URL(req.url).searchParams.get("wallet") ?? "");
    const cfg = await readConfig();
    const lp = lpPda(owner);
    const acc = await connection.getAccountInfo(lp);
    const shares = acc ? Number(decodeLp(acc.data).shares) / 1e6 : 0;
    const nav = Number((await connection.getTokenAccountBalance(cfg.vault)).value.amount) / 1e6;
    const totalShares = Number(cfg.totalShares) / 1e6;
    const sharePrice = totalShares ? nav / totalShares : 1;

    let netIn = 0;
    let first: number | null = null;
    if (acc) {
      const sigs = await connection.getSignaturesForAddress(lp, { limit: 200 });
      const txs = await connection.getParsedTransactions(sigs.map((s) => s.signature), { maxSupportedTransactionVersion: 0 });
      const mint = cfg.usdcMint.toBase58();
      const vault = cfg.vault.toBase58();
      for (const [i, tx] of txs.entries()) {
        if (!tx?.meta || tx.meta.err) continue;
        const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
        const vaultIdx = keys.indexOf(vault);
        const bal = (arr: typeof tx.meta.preTokenBalances) =>
          Number(arr?.find((b) => b.accountIndex === vaultIdx && b.mint === mint)?.uiTokenAmount.amount ?? 0) / 1e6;
        netIn += bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances);
        const t = sigs[i].blockTime;
        if (t && (first === null || t < first)) first = t;
      }
    }
    const value = shares * sharePrice;
    return NextResponse.json({ shares, sharePrice, value, netIn, earned: value - netIn, since: first });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
