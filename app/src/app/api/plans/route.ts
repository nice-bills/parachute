import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { installCache } from "@/lib/server/cache";
import { plansOf, renewDue } from "@/lib/server/plans";

installCache();

// A wallet's auto-renewing covers. Reading them also renews any whose cover has ended,
// so a visit is enough to keep them going even between the keeper's rounds.
export async function GET(req: Request) {
  try {
    const owner = new URL(req.url).searchParams.get("owner");
    await Promise.race([renewDue().catch(() => null), new Promise((ok) => setTimeout(ok, 8000))]);
    return NextResponse.json({ plans: await plansOf(owner ? new PublicKey(owner) : undefined) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
