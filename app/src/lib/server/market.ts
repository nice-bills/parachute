import fs from "node:fs";
import path from "node:path";
import { installCache } from "./cache";
import { coinByMint, coinDetail, dailyPrices, search, CoinDetail, CG_PLAN } from "../coingecko";
import { FLOOR_MAX, FLOOR_MIN, LAYERS, Priors, quote, simReturns, Tenor, TENORS, tierFor, QuoteOutput, layerFor } from "../pricing";
import { tradesWeekdaysOnly, weekdayRule, groupOf } from "../universe";

installCache();

let priors: Priors | null | undefined;
export function loadPriors(): Priors | null {
  if (priors !== undefined) return priors;
  try {
    priors = JSON.parse(fs.readFileSync(path.join(process.cwd(), "public", "priors.json"), "utf8"));
  } catch {
    priors = null;
  }
  return priors ?? null;
}

const looksLikeMint = (q: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);

/** Find a CoinGecko coin from a mint address, a coin id, a symbol or a name. */
export async function resolveCoin(q: string): Promise<CoinDetail> {
  const s = q.trim();
  if (!s) throw new Error("Type a token name, symbol or mint address.");
  if (looksLikeMint(s)) {
    const ref = await coinByMint(s);
    if (!ref) throw new Error("CoinGecko doesn't list that mint yet.");
    return coinDetail(ref.id);
  }
  try {
    return await coinDetail(s.toLowerCase());
  } catch {
    const hits = await search(s);
    if (!hits.length) throw new Error(`No CoinGecko coin matches "${s}".`);
    return coinDetail(hits[0].id);
  }
}

/** One price on the grid of lengths and floors a buyer can pick. */
export type GridQuote = Omit<QuoteOutput, "sample"> & { tenor: Tenor; floorPct: number; floorDrop: number; limitDrop: number };

export type TokenQuotes = {
  coin: CoinDetail;
  tier: string;
  days: number;
  history: [number, number][];
  /** the 10%, 20% and 30% floors at 1 and 7 days (Explore, Blinks, the onchain index) */
  quotes: (QuoteOutput & { tenor: Tenor; layer: number; floorDrop: number; limitDrop: number })[];
  /** every length in TENORS and every whole-percent floor from FLOOR_MIN to FLOOR_MAX */
  grid: GridQuote[];
  plan: string;
  at: string;
  group: string | null;
};

export async function quotesFor(q: string): Promise<TokenQuotes> {
  const coin = await resolveCoin(q);
  const hist = await dailyPrices(coin.id);
  const prices = hist.map((p) => p[1]);
  const tier = tierFor(coin.marketCap);
  // Stocks and real-world assets don't behave like crypto peers, so they are priced on their own history.
  const weekdays = tradesWeekdaysOnly(coin.id);
  const pri = weekdays ? null : loadPriors();
  const quotes: TokenQuotes["quotes"] = [];
  const grid: GridQuote[] = [];
  for (const tenor of TENORS) {
    const rule = weekdayRule(coin.id, tenor);
    // One simulation per length; every floor reads the same simulated returns.
    const sim = simReturns(prices, tenor);
    for (let f = FLOOR_MIN; f <= FLOOR_MAX; f++) {
      const l = layerFor(f);
      const out = quote({ prices, tenor, layer: l, tier, priors: pri, volume24hUsd: coin.volume24h, sim });
      if (rule && out.ok) Object.assign(out, { ok: false, reason: rule });
      const { sample, ...rest } = out;
      grid.push({ ...rest, tenor, floorPct: f, ...l });
      const i = LAYERS.findIndex((x) => x.floorDrop === l.floorDrop && x.limitDrop === l.limitDrop);
      if (i >= 0 && (tenor === 1 || tenor === 7)) quotes.push({ ...out, sample: sample.slice(0, 400), tenor, layer: i, ...l });
    }
  }
  return {
    coin, tier, days: prices.length, history: hist, quotes, grid, plan: CG_PLAN, at: new Date().toISOString(),
    group: groupOf(coin.id) ?? (weekdays ? "stock" : null),
  };
}
