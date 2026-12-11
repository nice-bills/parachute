import { NextResponse, connection as dynamicRequest } from "next/server";
import { getExplore } from "@/lib/server/exploreStore";
import { toReport } from "@/lib/report";

// The weekly crash report as data: each token's last 7 days, and what 7-day cover
// bought at the start (priced only on what was known then) would have cost and paid.
export async function GET() {
  await dynamicRequest();
  const e = getExplore();
  if (!e) return NextResponse.json({ error: "The report isn't built yet." }, { status: 503 });
  return NextResponse.json(toReport(e));
}
