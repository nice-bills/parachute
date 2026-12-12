import { quotesFor, loadPriors } from "./market";
import { LAYERS, payoutFraction, quote, tierFor } from "../pricing";
import { tradesWeekdaysOnly } from "../universe";
import { replay } from "../replay";
import { UNIVERSE, MIN_VOLUME_USD, Group } from "../universe";

export type ExploreRow = {
  id: string; symbol: string; name: string; image: string; mint: string | null; group: Group;
  price: number; change24h: number | null; volume24h: number; listed: boolean;
  /** 7-day cover, per layer (−10%, −20%, −30% floors) */
  rate7: number[]; pAny7: number[]; ok7: boolean[]; reason7: (string | null)[];
  /** weeks in the last year the −10% 7-day cover would have paid */
  paid: number; weeks: number;
  spark: number[];
  /** The crash report: the last 7 days of daily closes, and what 7-day cover bought at the start would have cost and paid, per layer (fractions of cover). */
  week: { start: number; end: number; s0: number; s1: number; R: number; cost: (number | null)[]; pay: number[] } | null;
};
export type Explore = { at: string; rows: ExploreRow[]; skipped: { id: string; why: string }[] };

export async function buildExplore(log: (m: string) => void = () => undefined): Promise<Explore> {
  const rows: ExploreRow[] = [];
  const skipped: { id: string; why: string }[] = [];
  for (const u of UNIVERSE) {
    try {
      const t = await quotesFor(u.id, { facts: false });
      const q7 = t.quotes.filter((q) => q.tenor === 7).sort((a, b) => a.layer - b.layer);
      const r = replay(t.history, 7, { floorDrop: 0.1, limitDrop: 0.4 });
      rows.push({
        id: t.coin.id, symbol: u.symbol, name: t.coin.name, image: t.coin.image, mint: t.coin.mint, group: u.group,
        price: t.coin.price, change24h: t.coin.change24h, volume24h: t.coin.volume24h,
        listed: t.coin.volume24h >= MIN_VOLUME_USD && !!t.coin.mint,
        rate7: q7.map((q) => q.rate), pAny7: q7.map((q) => q.pAny), ok7: q7.map((q) => q.ok), reason7: q7.map((q) => q.reason ?? null),
        paid: r.paid, weeks: r.total,
        spark: t.history.slice(-30).map((p) => p[1]),
        week: lastWeek(t.history, t.coin.marketCap, t.coin.volume24h, tradesWeekdaysOnly(t.coin.id)),
      });
      log(`${u.symbol}: 7d −10% ${(q7[0].rate * 100).toFixed(2)}%, paid ${r.paid}/${r.total}`);
    } catch (e) {
      skipped.push({ id: u.id, why: (e as Error).message });
      log(`${u.symbol}: skipped, ${(e as Error).message}`);
    }
  }
  return { at: new Date().toISOString(), rows, skipped };
}

/** What happened over the last 7 days, and what cover bought a week ago (priced only on prices known then) would have done. */
function lastWeek(history: [number, number][], marketCap: number, volume: number, weekdays: boolean): ExploreRow["week"] {
  if (history.length < 30) return null;
  const [t0, s0] = history[history.length - 8];
  const [t1, s1] = history[history.length - 1];
  if (!(s0 > 0 && s1 > 0)) return null;
  const R = s1 / s0 - 1;
  const before = history.slice(0, -7).map((p) => p[1]);
  const cost = LAYERS.map((l) => {
    const q = quote({ prices: before, tenor: 7, layer: l, tier: tierFor(marketCap), priors: weekdays ? null : loadPriors(), volume24hUsd: volume });
    return q.ok ? q.rate : null;
  });
  return { start: t0, end: t1, s0, s1, R, cost, pay: LAYERS.map((l) => payoutFraction(R, l)) };
}
