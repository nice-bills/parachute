import { quotesFor } from "./market";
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
};
export type Explore = { at: string; rows: ExploreRow[]; skipped: { id: string; why: string }[] };

export async function buildExplore(log: (m: string) => void = () => undefined): Promise<Explore> {
  const rows: ExploreRow[] = [];
  const skipped: { id: string; why: string }[] = [];
  for (const u of UNIVERSE) {
    try {
      const t = await quotesFor(u.id);
      const q7 = t.quotes.filter((q) => q.tenor === 7).sort((a, b) => a.layer - b.layer);
      const r = replay(t.history, 7, { floorDrop: 0.1, limitDrop: 0.4 });
      rows.push({
        id: t.coin.id, symbol: u.symbol, name: t.coin.name, image: t.coin.image, mint: t.coin.mint, group: u.group,
        price: t.coin.price, change24h: t.coin.change24h, volume24h: t.coin.volume24h,
        listed: t.coin.volume24h >= MIN_VOLUME_USD && !!t.coin.mint,
        rate7: q7.map((q) => q.rate), pAny7: q7.map((q) => q.pAny), ok7: q7.map((q) => q.ok), reason7: q7.map((q) => q.reason ?? null),
        paid: r.paid, weeks: r.total,
        spark: t.history.slice(-30).map((p) => p[1]),
      });
      log(`${u.symbol}: 7d −10% ${(q7[0].rate * 100).toFixed(2)}%, paid ${r.paid}/${r.total}`);
    } catch (e) {
      skipped.push({ id: u.id, why: (e as Error).message });
      log(`${u.symbol}: skipped, ${(e as Error).message}`);
    }
  }
  return { at: new Date().toISOString(), rows, skipped };
}
