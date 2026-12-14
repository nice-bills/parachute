import { installCache } from "@/lib/server/cache";
import { NextResponse } from "next/server";
import { signBackedQuote } from "@/lib/server/backings";

installCache();

// POST {backing, buyer}: a signed quote for this wallet's free floor, on the offer's own terms.
export async function POST(req: Request) {
  try {
    const { backing, buyer } = (await req.json()) as { backing: string; buyer: string };
    const s = await signBackedQuote(backing, buyer);
    const str = Object.fromEntries(Object.entries(s.quote).map(([k, v]) => [k, v.toString()]));
    return NextResponse.json({
      quote: str,
      message: Buffer.from(s.message).toString("base64"),
      signature: Buffer.from(s.signature).toString("base64"),
      oracle: s.oracle.toBase58(),
      coin: s.coin,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
