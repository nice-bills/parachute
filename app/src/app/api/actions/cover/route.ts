import { connection as dynamicRequest } from "next/server";
import { PublicKey, Transaction, ComputeBudgetProgram } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
import { quotesFor } from "@/lib/server/market";
import { signQuote } from "@/lib/server/signQuote";
import { connection, usdcMint } from "@/lib/server/chain";
import { oracle } from "@/lib/server/oracle";
import { ed25519Ix, buyPolicyIx } from "@/lib/onchain";
import { ACTION_HEADERS, json } from "@/lib/server/actions";
import { siteOrigin } from "@/lib/server/origin";

// A Blink: buy Parachute cover straight from a post. GET describes it, POST returns
// the transaction for the wallet to sign. Devnet, test USDC: if the wallet has too
// little, the same transaction mints it some (test USDC has no value).
const FLOORS = [10, 20, 30];
const params = (req: Request) => {
  const u = new URL(req.url);
  const floor = FLOORS.indexOf(Number(u.searchParams.get("floor") ?? 10));
  const days = u.searchParams.get("days") === "1" ? 1 : 7;
  return { u, token: u.searchParams.get("token") || "bonk", floor: floor < 0 ? 0 : floor, days: days as 1 | 7, cover: Number(u.searchParams.get("cover") ?? 0) };
};
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: 2 });

export async function GET(req: Request) {
  await dynamicRequest();
  const { u, token, floor, days } = params(req);
  try {
    const t = await quotesFor(token);
    const q = t.quotes.find((x) => x.tenor === days && x.layer === floor)!;
    const sym = t.coin.symbol.toUpperCase();
    const base = `${siteOrigin(req)}/api/actions/cover?token=${encodeURIComponent(t.coin.id)}&days=${days}`;
    const ends = new Date(Date.now() + days * 86_400_000).toLocaleDateString("en", { month: "short", day: "numeric" });
    return json({
      type: "action",
      icon: `${siteOrigin(req)}/blink-icon.png`,
      title: `Protect your ${sym} for ${days === 7 ? "7 days" : "1 day"}`,
      description: q.ok
        ? `If ${sym} falls more than ${FLOORS[floor]}% by ${ends}, you get paid in USDC. ${usd(q.rate * 1000)} per $1,000 today, priced from a year of CoinGecko prices. Solana devnet, test USDC.`
        : (q.reason ?? "No cover for this token right now."),
      label: "Protect",
      disabled: !q.ok,
      links: {
        actions: [
          ...[100, 1000].map((c) => ({ type: "transaction", label: `${usd(c)} for ${usd(c * q.rate)}`, href: `${base}&floor=${FLOORS[floor]}&cover=${c}` })),
          {
            type: "transaction",
            label: "Protect",
            href: `${base}&cover={cover}&floor={floor}`,
            parameters: [
              { name: "cover", label: "US dollars to protect", type: "number", required: true, min: 1, max: 100000 },
              { name: "floor", label: "Pays if it falls more than", type: "select", required: true, options: FLOORS.map((f, i) => ({ label: `${f}%`, value: String(f), selected: i === floor })) },
            ],
          },
        ],
      },
    });
  } catch (e) {
    return json({ message: (e as Error).message }, 400);
  }
}

export async function POST(req: Request) {
  const { token, floor, days, cover } = params(req);
  try {
    const { account } = (await req.json()) as { account: string };
    const buyer = new PublicKey(account);
    const s = await signQuote({ coin: token, tenor: days, layer: floor, coverUsd: cover, buyer: buyer.toBase58() });
    const mint = await usdcMint();
    const ata = getAssociatedTokenAddressSync(mint, buyer);
    const bal = await connection.getTokenAccountBalance(ata).then((b) => BigInt(b.value.amount)).catch(() => 0n);
    const topUp = bal < s.quote.premium;
    const tx = new Transaction({ feePayer: buyer, ...(await connection.getLatestBlockhash("confirmed")) });
    tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }));
    tx.add(createAssociatedTokenAccountIdempotentInstruction(buyer, ata, buyer, mint));
    if (topUp) tx.add(createMintToInstruction(mint, ata, oracle().publicKey, 100_000_000n + s.quote.premium));
    tx.add(ed25519Ix(s.oracle, s.message, s.signature), buyPolicyIx(s.quote, ata));
    if (topUp) tx.partialSign(oracle());
    const sym = s.coin.symbol.toUpperCase();
    return json({
      type: "transaction",
      transaction: tx.serialize({ requireAllSignatures: false }).toString("base64"),
      message: `Covered: ${usd(cover)} of ${sym} for ${days === 7 ? "7 days" : "1 day"}, pays below a ${FLOORS[floor]}% fall.${s.streak?.discount ? ` No-claim discount: ${Math.round(s.streak.discount * 100)}% off.` : ""}${topUp ? " Includes test USDC to pay with." : ""}`,
    });
  } catch (e) {
    return json({ message: (e as Error).message }, 400);
  }
}

export const OPTIONS = () => new Response(null, { headers: ACTION_HEADERS });
