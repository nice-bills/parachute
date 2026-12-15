import { NextResponse, connection as dynamicRequest } from "next/server";
import { getExplore } from "@/lib/server/exploreStore";
import { computeVix } from "@/lib/vix";
import { PROGRAM_ID, decodeIndex, indexPda, u128ToPrice } from "@/lib/onchain";
import { connection } from "@/lib/server/chain";
import { PublicKey } from "@solana/web3.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "public, max-age=30",
};

type OnchainIndexEntry = {
  symbol: string;
  mint: string;
  pda: string;
  spot: number;
  rate7d10Bps: number;
  pAny7d10Bps: number;
  updatedAt: number;
};

let cachedOnchain: { at: number; items: OnchainIndexEntry[] } | null = null;

async function readOnchainIndex(tokens: { symbol: string; mint: string | null }[]): Promise<OnchainIndexEntry[]> {
  if (cachedOnchain && Date.now() - cachedOnchain.at < 60_000) return cachedOnchain.items;
  try {
    const withMint = tokens.filter((t): t is { symbol: string; mint: string } => !!t.mint);
    const pdas = withMint.map((t) => indexPda(new PublicKey(t.mint)));
    const infos = await connection.getMultipleAccountsInfo(pdas, "confirmed");
    const items: OnchainIndexEntry[] = [];
    for (let i = 0; i < infos.length; i++) {
      const acc = infos[i];
      if (!acc || !acc.owner.equals(PROGRAM_ID)) continue;
      try {
        const d = decodeIndex(acc.data);
        items.push({
          symbol: withMint[i].symbol,
          mint: withMint[i].mint,
          pda: pdas[i].toBase58(),
          spot: u128ToPrice(d.price),
          rate7d10Bps: d.ratesBps[3] ?? 0,
          pAny7d10Bps: d.pAnyBps[3] ?? 0,
          updatedAt: Number(d.updatedAt),
        });
      } catch {
        // skip unreadable account
      }
    }
    cachedOnchain = { at: Date.now(), items };
    return items;
  } catch {
    return cachedOnchain?.items ?? [];
  }
}

export async function GET() {
  await dynamicRequest();
  const explore = getExplore();
  if (!explore) {
    return NextResponse.json({ error: "The market snapshot isn't built yet." }, { status: 503, headers: CORS });
  }
  const vix = computeVix(explore);
  const onchain = await readOnchainIndex(vix.tokens);
  return NextResponse.json(
    {
      ...vix,
      program: PROGRAM_ID.toBase58(),
      onchain,
      attribution: "Data by CoinGecko API · Published on Solana devnet",
    },
    { headers: CORS },
  );
}
