import { NextResponse, connection as dynamicRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/server/chain";
import { coinByMint } from "@/lib/coingecko";
import { PROGRAM_ID, decodePolicy, STATUS, u128ToPrice } from "@/lib/onchain";
import { siteOrigin } from "@/lib/server/origin";

// What a wallet shows for a cover token: its name, picture and terms, read from the policy on
// Solana. The token's onchain metadata points here.
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const px = (n: number) => (n >= 1 ? usd(n) : `$${n.toPrecision(3)}`);

export async function GET(req: Request, ctx: { params: Promise<{ policy: string }> }) {
  await dynamicRequest();
  const { policy } = await ctx.params;
  let key: PublicKey;
  try {
    key = new PublicKey(policy);
  } catch {
    return NextResponse.json({ error: "Not a policy address" }, { status: 400 });
  }
  const acc = await connection.getAccountInfo(key);
  if (!acc || !acc.owner.equals(PROGRAM_ID)) return NextResponse.json({ error: "No such policy" }, { status: 404 });
  let p: ReturnType<typeof decodePolicy>;
  try {
    p = decodePolicy(acc.data);
  } catch {
    return NextResponse.json({ error: "No such policy" }, { status: 404 });
  }
  const ref = await coinByMint(p.coveredMint.toBase58()).catch(() => null);
  const sym = ref?.symbol?.toUpperCase() ?? "token";
  const origin = siteOrigin(req);
  const ends = new Date(Number(p.expiry) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const floor = u128ToPrice(p.floor);
  return NextResponse.json(
    {
      name: `Parachute cover #${p.policyId % 1_000_000n}`,
      symbol: "COVER",
      description: `A price floor on ${sym}. If ${sym} ends below ${px(floor)} on ${ends}, whoever holds this token is paid in USDC, up to ${usd(Number(p.maxPayout) / 1e6)}. Send or sell it like any token. Solana devnet.`,
      image: `${origin}/api/share/${key.toBase58()}`,
      external_url: `${origin}/policies`,
      attributes: [
        { trait_type: "Token", value: sym },
        { trait_type: "Floor", value: px(floor) },
        { trait_type: "Covers", value: usd(Number(p.cover) / 1e6) },
        { trait_type: "Pays up to", value: usd(Number(p.maxPayout) / 1e6) },
        { trait_type: "Ends", value: ends },
        { trait_type: "Status", value: STATUS[p.status] ?? String(p.status) },
      ],
    },
    { headers: { "cache-control": "public, max-age=60" } },
  );
}
