import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { connection } from "./chain";
import { settlePolicy } from "./settle";
import { PROGRAM_ID, POLICY_DISC, decodePolicy } from "../onchain";
import { streakFrom, Streak } from "../streak";

/** A wallet's no-claim streak, read from its policies on chain. With settle, ended covers
 *  that nobody has settled yet are settled first (paying out any that are due). */
export async function walletStreak(owner: PublicKey, opts: { settle?: boolean } = {}): Promise<Streak> {
  const accs = await connection.getProgramAccounts(PROGRAM_ID, {
    filters: [
      { memcmp: { offset: 0, bytes: bs58.encode(POLICY_DISC()) } },
      { memcmp: { offset: 16, bytes: owner.toBase58() } },
    ],
  });
  const now = Math.floor(Date.now() / 1000);
  const pols = accs.map(({ pubkey, account }) => ({ pubkey, p: decodePolicy(account.data) }));
  if (opts.settle) {
    const due = pols.filter(({ p }) => p.status === 0 && Number(p.expiry) <= now).slice(0, 6);
    const done = await Promise.allSettled(due.map(({ pubkey }) => settlePolicy(pubkey)));
    if (done.some((d) => d.status === "fulfilled")) return walletStreak(owner);
  }
  return streakFrom(
    pols
      .filter(({ p }) => Number(p.expiry) <= now && (p.status === 0 || p.status === 1 || p.status === 2))
      .map(({ p }) => ({
        expiry: Number(p.expiry),
        coverUsd: Number(p.cover) / 1e6,
        paid: p.status === 0 ? null : p.status === 2,
      })),
    now,
  );
}
