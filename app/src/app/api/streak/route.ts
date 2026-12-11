import { NextResponse, connection as dynamicRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { installCache } from "@/lib/server/cache";
import { walletStreak } from "@/lib/server/streak";

installCache();

// A wallet's no-claim discount. Settles its ended covers first, so the streak is up to date.
export async function GET(req: Request) {
  await dynamicRequest();
  try {
    const w = new URL(req.url).searchParams.get("wallet") ?? "";
    return NextResponse.json(await walletStreak(new PublicKey(w), { settle: true }));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
