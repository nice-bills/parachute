import fs from "node:fs";
import path from "node:path";
import { installCache } from "./cache";
import { coinByMint, coinDetail, dailyPrices, search, CoinDetail, CG_PLAN } from "../coingecko";
import { LAYERS, Priors, quote, Tenor, tierFor, QuoteOutput } from "../pricing";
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

export type TokenQuotes = {
  coin: CoinDetail;
  tier: string;
  days: number;
  history: [number, number][];
  quotes: (QuoteOutput & { tenor: Tenor; layer: number; floorDrop: number; limitDrop: number })[];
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
  const quotes = [];
  for (const tenor of [1, 7] as Tenor[]) {
    const rule = weekdayRule(coin.id, tenor);
    for (const [i, l] of LAYERS.entries()) {
      const out = quote({ prices, tenor, layer: l, tier, priors: weekdays ? null : loadPriors(), volume24hUsd: coin.volume24h });
      if (rule && out.ok) Object.assign(out, { ok: false, reason: rule });
      quotes.push({ ...out, sample: out.sample.slice(0, 400), tenor, layer: i, ...l });
    }
  }
  return {
    coin, tier, days: prices.length, history: hist, quotes, plan: CG_PLAN, at: new Date().toISOString(),
    group: groupOf(coin.id) ?? (weekdays ? "stock" : null),
  };
}
