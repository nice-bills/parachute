import { NextResponse, connection as dynamicRequest } from "next/server";
import { installCache } from "@/lib/server/cache";
import { riskReport } from "@/lib/server/risk";

installCache();

// GET /api/risk?q=<token name, symbol or Solana address>: how risky it is to hold, in plain words.
export async function GET(req: Request) {
  await dynamicRequest();
  const q = new URL(req.url).searchParams.get("q") ?? "";
  if (!q.trim()) return NextResponse.json({ error: "Paste a token's address or type its name." }, { status: 400 });
  try {
    return NextResponse.json(await riskReport(q));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
