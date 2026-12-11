import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { installCache } from "@/lib/server/cache";
import { settlePolicy } from "@/lib/server/settle";

installCache();

export async function POST(req: Request) {
  try {
    const { policy } = (await req.json()) as { policy: string };
    return NextResponse.json(await settlePolicy(new PublicKey(policy)));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
