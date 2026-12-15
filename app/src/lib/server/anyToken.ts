// Any Solana token by its address, read from CoinGecko's onchain (GeckoTerminal) data.
// Used when CoinGecko has no coin page for a mint, so a token launched this week can be
// priced: its pools give the price history and liquidity, its token info gives the risk
// flags that decide whether Parachute will cover it at all.
import { CG_PLAN, onchainPrices, poolOhlcv, PoolInfo, PricePoint, TokenInfo, tokenInfo, topPools } from "../coingecko";
import { twap } from "../pricing";

export type OnchainFacts = {
  /** USD in all its pools, and in the deepest one */
  liquidityUsd: number;
  deepestPool: PoolInfo | null;
  pools: number;
  holders: number | null;
  top10Pct: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  gtScore: number | null;
  /** days since its first pool opened */
  ageDays: number | null;
};

export type OnchainToken = {
  mint: string;
  symbol: string;
  name: string;
  image?: string;
  price: number;
  marketCap: number | null;
  volume24h: number;
  facts: OnchainFacts;
  pools: PoolInfo[];
};

export const onchainAvailable = () => CG_PLAN !== "public";

export async function onchainFacts(mint: string, pools?: PoolInfo[], info?: TokenInfo): Promise<OnchainFacts> {
  const ps = pools ?? (await topPools(mint));
  const ti = info ?? (await tokenInfo(mint).catch(() => null));
  const sorted = [...ps].sort((a, b) => b.reserveUsd - a.reserveUsd);
  const created = ps.map((p) => (p.createdAt ? Date.parse(p.createdAt) : NaN)).filter(Number.isFinite);
  return {
    liquidityUsd: ps.reduce((t, p) => t + (p.reserveUsd || 0), 0),
    deepestPool: sorted[0] ?? null,
    pools: ps.length,
    holders: ti?.holders ?? null,
    top10Pct: ti?.top10Pct ?? null,
    mintAuthority: ti?.mintAuthority ?? null,
    freezeAuthority: ti?.freezeAuthority ?? null,
    gtScore: ti?.gtScore ?? null,
    ageDays: created.length ? (Date.now() - Math.min(...created)) / 86_400_000 : null,
  };
}

export async function onchainToken(mint: string, opts: { fresh?: boolean } = {}): Promise<OnchainToken> {
  if (!onchainAvailable()) throw new Error("Cover by address needs the CoinGecko onchain API, which isn't set up on this server.");
  const [px, pools, info] = await Promise.all([
    onchainPrices([mint], { fresh: opts.fresh }),
    topPools(mint).catch(() => [] as PoolInfo[]),
    tokenInfo(mint).catch(() => null),
  ]);
  const p = px[mint];
  if (!p || !pools.length) throw new Error("CoinGecko has no Solana pool trading that address.");
  const facts = await onchainFacts(mint, pools, info ?? undefined);
  return {
    mint,
    symbol: (info?.symbol ?? mint.slice(0, 4)).toUpperCase(),
    name: info?.name ?? "Unnamed token",
    image: info?.image && !/missing/.test(info.image) ? info.image : undefined,
    price: p.price,
    marketCap: p.marketCap,
    volume24h: p.volume24h,
    facts: { ...facts, liquidityUsd: p.reserveUsd || facts.liquidityUsd },
    pools,
  };
}

/** Price history of the token in its deepest pool: daily for a year, and hourly for the last ~41 days. */
export async function onchainHistory(t: OnchainToken): Promise<{ daily: PricePoint[]; hourly: PricePoint[] }> {
  const pool = t.facts.deepestPool?.address;
  if (!pool) return { daily: [], hourly: [] };
  const [daily, hourly] = await Promise.all([
    poolOhlcv(pool, "day", 365, undefined, t.mint).catch(() => [] as PricePoint[]),
    poolOhlcv(pool, "hour", 1000, undefined, t.mint).catch(() => [] as PricePoint[]),
  ]);
  return { daily, hourly };
}

/**
 * Settlement price for a token CoinGecko only knows onchain. Reads hourly closes from its
 * three deepest pools, takes the liquidity-weighted median of each hour, then the
 * time-weighted average over the window. Pushing one pool around barely moves it.
 */
export async function onchainSettlePrice(mint: string, from: number, to: number) {
  const pools = (await topPools(mint)).sort((a, b) => b.reserveUsd - a.reserveUsd).slice(0, 3);
  if (!pools.length) throw new Error("CoinGecko lists no pool for this token any more.");
  const hours = Math.ceil((to - from) / 3_600_000) + 3;
  const series = await Promise.all(
    pools.map((p) => poolOhlcv(p.address, "hour", Math.min(1000, hours), Math.floor(to / 1000) + 3600, mint).catch(() => [] as PricePoint[])),
  );
  const byHour = new Map<number, { price: number; w: number }[]>();
  series.forEach((s, i) => {
    for (const [ts, price] of s) {
      const h = Math.floor(ts / 3_600_000) * 3_600_000;
      byHour.set(h, [...(byHour.get(h) ?? []), { price, w: Math.max(1, pools[i].reserveUsd) }]);
    }
  });
  const pts: PricePoint[] = [...byHour.entries()]
    .map(([h, xs]) => [h, weightedMedian(xs)] as PricePoint)
    .sort((a, b) => a[0] - b[0]);
  return { avg: twap(pts, from, to), points: pts.filter((p) => p[0] >= from && p[0] <= to).length, pools: pools.length };
}

export function weightedMedian(xs: { price: number; w: number }[]): number {
  const s = [...xs].sort((a, b) => a.price - b.price);
  const half = s.reduce((t, x) => t + x.w, 0) / 2;
  let acc = 0;
  for (const x of s) {
    acc += x.w;
    if (acc >= half) return x.price;
  }
  return s[s.length - 1].price;
}

/** Turn hourly closes into one close per 24 hours, counting back from the latest. */
export function dailyFromHourly(h: PricePoint[]): PricePoint[] {
  if (!h.length) return [];
  const out: PricePoint[] = [];
  const last = h[h.length - 1][0];
  for (let t = last; t >= h[0][0]; t -= 86_400_000) {
    let best: PricePoint | null = null;
    for (const p of h) if (p[0] <= t && (!best || p[0] > best[0])) best = p;
    if (best && (!out.length || out[out.length - 1][0] !== best[0])) out.push(best);
  }
  return out.reverse();
}
