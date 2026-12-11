import { NextResponse } from "next/server";
import { signQuote, QuoteRequest } from "@/lib/server/signQuote";

export async function POST(req: Request) {
  try {
    const s = await signQuote((await req.json()) as QuoteRequest);
    const str = Object.fromEntries(Object.entries(s.quote).map(([k, v]) => [k, v.toString()]));
    return NextResponse.json({
      quote: str,
      message: Buffer.from(s.message).toString("base64"),
      signature: Buffer.from(s.signature).toString("base64"),
      oracle: s.oracle.toBase58(),
      coin: s.coin,
      streak: s.streak,
      pricing: { rate: s.q.rate, pAny: s.q.pAny, pFull: s.q.pFull, z: s.q.z, expPayout: s.q.expPayout, textbook: s.q.textbook.expPayout },
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
