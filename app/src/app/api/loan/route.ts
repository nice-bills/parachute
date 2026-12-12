import { NextResponse, connection as dynamicRequest } from "next/server";
import { installCache } from "@/lib/server/cache";
import { previewLoans, signLoan } from "@/lib/server/loans";

installCache();

// GET: every loan size and length for an amount of a test token, priced from CoinGecko.
export async function GET(req: Request) {
  await dynamicRequest();
  try {
    const u = new URL(req.url);
    return NextResponse.json(await previewLoans(u.searchParams.get("token") ?? "BONK", Number(u.searchParams.get("amount") ?? 0)));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

// POST: signed loan terms for one wallet, good for 90 seconds. The program checks the signature,
// that the borrower is the one signing, and that the vault stays under its limit.
export async function POST(req: Request) {
  try {
    return NextResponse.json(await signLoan(await req.json()));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
