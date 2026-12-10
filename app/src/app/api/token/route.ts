import { NextResponse, connection as dynamicRequest } from "next/server";
import { quotesFor } from "@/lib/server/market";


export async function GET(req: Request) {
  await dynamicRequest();
  const q = new URL(req.url).searchParams.get("q") ?? "";
  try {
    return NextResponse.json(await quotesFor(q));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
