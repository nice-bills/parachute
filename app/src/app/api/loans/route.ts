import { NextResponse, connection as dynamicRequest } from "next/server";
import { usdcMint } from "@/lib/server/chain";
import { closeAllUnpaid, closeUnpaid, listLoans, readBook } from "@/lib/server/loans";

// GET: loans on chain (one wallet's with ?owner=), and the lending book.
export async function GET(req: Request) {
  await dynamicRequest();
  try {
    const owner = new URL(req.url).searchParams.get("owner") ?? undefined;
    const [loans, book, mint] = await Promise.all([listLoans(owner), readBook(), usdcMint()]);
    return NextResponse.json({ loans, book, usdcMint: mint.toBase58() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

// POST {loan}: close one unpaid loan past its grace day, so the vault keeps the tokens.
// POST {}: close every such loan. Anyone may ask; the program checks the dates.
export async function POST(req: Request) {
  try {
    const { loan } = (await req.json().catch(() => ({}))) as { loan?: string };
    return NextResponse.json(loan ? await closeUnpaid(loan) : { closed: await closeAllUnpaid() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
