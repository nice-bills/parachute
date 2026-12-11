import { NextResponse, connection as dynamicRequest } from "next/server";
import { getExplore } from "@/lib/server/exploreStore";

export async function GET() {
  await dynamicRequest();
  const e = getExplore();
  if (!e) return NextResponse.json({ error: "The token list isn't built yet." }, { status: 503 });
  return NextResponse.json(e);
}
