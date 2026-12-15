import { NextResponse, connection as dynamicRequest } from "next/server";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { connection, readConfig } from "@/lib/server/chain";
import { readBook } from "@/lib/server/loans";
import { PROGRAM_ID, POLICY_DISC, LOAN_DISC, decodePolicy } from "@/lib/onchain";

// The live counter: what has happened on Parachute, read straight from the chain.
// A loan's borrower sits 16 bytes in, so only those 32 bytes of each loan are read.
let last: { at: number; body: unknown } | null = null;

export async function GET() {
  await dynamicRequest();
  try {
    if (last && Date.now() - last.at < 20_000) return NextResponse.json(last.body);
    const slice = { offset: 16, length: 32 };
    const [cfg, pols, loans, book] = await Promise.all([
      readConfig(),
      connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(POLICY_DISC()) } }] }),
      connection.getProgramAccounts(PROGRAM_ID, { dataSlice: slice, filters: [{ memcmp: { offset: 0, bytes: bs58.encode(LOAN_DISC()) } }] }),
      readBook().catch(() => null),
    ]);
    const ps = pols.map((a) => decodePolicy(a.account.data));
    const wallets = new Set([...ps.map((p) => p.owner.toBase58()), ...loans.map((a) => new PublicKey(a.account.data).toBase58())]);
    // Paid to people holding cover: settled payouts (status 2), with early sellbacks (status 3) reported separately.
    const paid = ps.filter((p) => p.status === 2);
    const sold = ps.filter((p) => p.status === 3);
    const body = {
      covers: Number(cfg.policiesSold),
      wallets: wallets.size,
      paidOut: paid.reduce((t, p) => t + Number(p.payout) / 1e6, 0),
      payouts: paid.length,
      soldBack: sold.reduce((t, p) => t + Number(p.payout) / 1e6, 0),
      soldBackCount: sold.length,
      premiums: Number(cfg.premiumsEarned) / 1e6,
      loans: book?.opened ?? 0,
      lent: book?.lent ?? 0,
      at: new Date().toISOString(),
    };
    last = { at: Date.now(), body };
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
