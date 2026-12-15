import { NextResponse, connection as dynamicRequest } from "next/server";
import { quotesFor } from "@/lib/server/market";
import { dailyFromHourly } from "@/lib/server/anyToken";
import { FLOOR_MAX, FLOOR_MIN, layerFor, payoutFraction } from "@/lib/pricing";
import { installCache } from "@/lib/server/cache";

installCache();

// Whole-wallet cover, replayed on the past year. Each token's floor pays on its own, but tokens
// crash together, so what matters to the buyer (and the vault) is the whole wallet's payout in
// each past window. This lines up every token's CoinGecko history by UTC day and replays it.
type Item = { q: string; cover: number };

export async function POST(req: Request) {
  await dynamicRequest();
  try {
    const body = (await req.json()) as { items: Item[]; tenor: number; floorPct: number };
    const tenor = Number(body.tenor);
    const floorPct = Number(body.floorPct);
    if (!Number.isInteger(tenor) || tenor < 1 || tenor > 90) throw new Error("Pick a valid cover length.");
    if (!Number.isFinite(floorPct) || floorPct < FLOOR_MIN || floorPct > FLOOR_MAX) {
      throw new Error(`Pick a floor between ${FLOOR_MIN}% and ${FLOOR_MAX}%.`);
    }
    const layer = layerFor(floorPct);
    const items = (Array.isArray(body.items) ? body.items : [])
      .slice(0, 10)
      .filter((i) => typeof i?.q === "string" && i.q.trim().length > 0 && Number.isFinite(Number(i.cover)) && Number(i.cover) > 0);
    if (!items.length) throw new Error("Pick at least one token.");

    const day = (ms: number) => Math.floor(ms / 86_400_000);
    const series: { symbol: string; cover: number; byDay: Map<number, number> }[] = [];
    for (const it of items) {
      const t = await quotesFor(it.q, { facts: false });
      const daily = t.young ? dailyFromHourly(t.history) : t.history;
      series.push({ symbol: t.coin.symbol.toUpperCase(), cover: Number(it.cover), byDay: new Map(daily.map(([ms, p]) => [day(ms), p])) });
    }

    const allDays = [...new Set(series.flatMap((s) => [...s.byDay.keys()]))].sort((a, b) => a - b);
    type W = { start: number; total: number; paid: { symbol: string; usd: number }[]; covered: number };
    const windows: W[] = [];
    for (const d of allDays) {
      let total = 0;
      let covered = 0;
      const paid: W["paid"] = [];
      for (const s of series) {
        const a = s.byDay.get(d);
        const b = s.byDay.get(d + tenor);
        if (!a || !b) continue;
        covered++;
        const usd = s.cover * payoutFraction(b / a - 1, layer);
        if (usd > 0) paid.push({ symbol: s.symbol, usd });
        total += usd;
      }
      // Count a window only when at least half the wallet has prices for it.
      if (covered * 2 >= series.length) windows.push({ start: d * 86_400_000, total, paid, covered });
    }
    if (windows.length < 10) throw new Error("Not enough shared history to replay this wallet yet.");

    const n = windows.length;
    const pAnyJoint = windows.filter((w) => w.total > 0).length / n;
    // The same chance if the tokens moved independently, from each token's own payout rate.
    const perToken = series.map((s) => {
      let c = 0;
      let m = 0;
      for (const w of windows) {
        const a = s.byDay.get(day(w.start));
        const b = s.byDay.get(day(w.start) + tenor);
        if (!a || !b) continue;
        m++;
        if (payoutFraction(b / a - 1, layer) > 0) c++;
      }
      return m ? c / m : 0;
    });
    const pAnyIndependent = 1 - perToken.reduce((t, p) => t * (1 - p), 1);
    const worst = windows.reduce((a, b) => (b.total > a.total ? b : a));
    const multi = windows.filter((w) => w.paid.length >= 2).length / n;
    const mean = windows.reduce((t, w) => t + w.total, 0) / n;
    const coverTotal = series.reduce((t, s) => t + s.cover, 0);

    return NextResponse.json({
      windows: n,
      from: windows[0].start,
      to: windows[n - 1].start,
      pAnyJoint,
      pAnyIndependent,
      pTwoOrMore: multi,
      meanPayout: mean,
      coverTotal,
      worst: { start: worst.start, total: worst.total, paid: worst.paid.sort((a, b) => b.usd - a.usd) },
      maxPayout: series.reduce((t, s) => t + s.cover * (layer.limitDrop - layer.floorDrop), 0),
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
