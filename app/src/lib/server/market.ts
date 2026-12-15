import fs from "node:fs";
import path from "node:path";
import { installCache } from "./cache";
import { coinByMint, coinDetail, dailyPrices, hourlyPrices, search, CoinDetail, CG_PLAN, PricePoint } from "../coingecko";
import {
  FLOOR_MAX, FLOOR_MIN, LAYERS, Priors, quote, simReturns, Tenor, TENORS, tierFor, QuoteOutput, layerFor,
  Youth, youthPriors, YOUNG_DAYS, YOUNG_MIN_HOURS, YOUNG_TENORS, onchainRefusal, ONCHAIN_RULES,
} from "../pricing";
import { tradesWeekdaysOnly, weekdayRule, groupOf, UNIVERSE } from "../universe";
import { dailyFromHourly, onchainAvailable, onchainFacts, OnchainFacts, onchainHistory, onchainToken, OnchainToken } from "./anyToken";

installCache();

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "public", file), "utf8")) as T;
  } catch {
    return null;
  }
}
let priors: Priors | null | undefined;
export function loadPriors(): Priors | null {
  if (priors === undefined) priors = readJson<Priors>("priors.json");
  return priors ?? null;
}
let youth: Youth | null | undefined;
export function loadYouth(): Youth | null {
  if (youth === undefined) youth = readJson<Youth>("youth.json");
  return youth ?? null;
}

export const looksLikeMint = (q: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);

/** A coin to price: a CoinGecko coin page, or a token CoinGecko knows only from its onchain pools. */
export type Coin = CoinDetail & { source: "coingecko" | "onchain" };

/** Find a token from a mint address, a coin id, a symbol or a name. */
export async function resolveCoin(q: string, opts: { fresh?: boolean } = {}): Promise<{ coin: Coin; onchain?: OnchainToken }> {
  const s = q.trim();
  if (!s) throw new Error("Type a token name, symbol or mint address.");
  if (looksLikeMint(s)) {
    const ref = await coinByMint(s);
    if (ref) return { coin: { ...(await coinDetail(ref.id, opts)), source: "coingecko" } };
    // Not on a CoinGecko coin page yet: read it from its pools.
    if (!onchainAvailable()) throw new Error("CoinGecko doesn't list that mint yet.");
    const t = await onchainToken(s, opts);
    return {
      coin: {
        id: s, symbol: t.symbol, name: t.name, image: t.image ?? "", mint: s, price: t.price,
        marketCap: t.marketCap ?? 0, volume24h: t.volume24h, change24h: null, source: "onchain",
      },
      onchain: t,
    };
  }
  try {
    return { coin: { ...(await coinDetail(s.toLowerCase(), opts)), source: "coingecko" } };
  } catch {
    const hits = await search(s);
    if (!hits.length) throw new Error(`No CoinGecko coin matches "${s}". Paste its mint address to price it from its pools.`);
    return { coin: { ...(await coinDetail(hits[0].id, opts)), source: "coingecko" } };
  }
}

/** One price on the grid of lengths and floors a buyer can pick. */
export type GridQuote = Omit<QuoteOutput, "sample"> & { tenor: Tenor; floorPct: number; floorDrop: number; limitDrop: number };

export type TokenQuotes = {
  coin: Coin;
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
  /** priced as a token in its first weeks: hourly history, peers scaled by the youth study */
  young: { ageDays: number; hours: number; bucket: string; tokensInStudy: number } | null;
  /** what CoinGecko's onchain data says about its pools and holders, when available */
  onchain: OnchainFacts | null;
  /** a reason that stops every length and floor, from the onchain checks */
  refusal: string | null;
};

const listed = (id: string) => UNIVERSE.some((u) => u.id === id);

export async function quotesFor(q: string, opts: { facts?: boolean; freshSpot?: boolean } = {}): Promise<TokenQuotes> {
  const { coin, onchain: tok } = await resolveCoin(q, { fresh: opts.freshSpot });

  // Pools and holders: always for a token known only onchain; for a CoinGecko coin, when the plan allows.
  let facts: OnchainFacts | null = tok?.facts ?? null;
  if (!facts && opts.facts !== false && coin.mint && onchainAvailable()) facts = await onchainFacts(coin.mint).catch(() => null);

  // History: a year of daily closes. A token younger than YOUNG_DAYS is priced from hourly closes.
  let hist: PricePoint[];
  let hourly: PricePoint[] = [];
  if (tok) {
    const h = await onchainHistory(tok);
    hist = h.daily;
    hourly = h.hourly;
  } else {
    hist = await dailyPrices(coin.id);
  }
  const isYoung = hist.length < YOUNG_DAYS;
  if (isYoung && !tok) hourly = await hourlyPrices(coin.id, 90).catch(() => []);
  const firstSeen = (isYoung ? hourly[0]?.[0] : hist[0]?.[0]) ?? Date.now();
  const ageDays = facts?.ageDays ?? (Date.now() - firstSeen) / 86_400_000;
  const series = isYoung ? dailyFromHourly(hourly) : hist;
  const prices = series.map((p) => p[1]);

  const tier = tierFor(coin.marketCap);
  const weekdays = tradesWeekdaysOnly(coin.id);
  const yo = loadYouth();
  const basePriors = weekdays ? null : loadPriors();
  const pri = isYoung && basePriors && yo ? youthPriors(basePriors, tier, ageDays, yo) : basePriors;

  // Rug checks for anything off the listed set: who can mint, who can freeze, how concentrated, how deep.
  let refusal: string | null = null;
  if (facts && !listed(coin.id)) {
    refusal = onchainRefusal(
      { liquidityUsd: facts.liquidityUsd, volume24h: coin.volume24h, top10Pct: facts.top10Pct, mintAuthority: facts.mintAuthority, freezeAuthority: facts.freezeAuthority },
      coin.symbol,
    );
  }
  if (!refusal && isYoung && hourly.length < YOUNG_MIN_HOURS)
    refusal = `${coin.symbol} has traded for ${hourly.length} hours. Parachute needs ${YOUNG_MIN_HOURS} hours of prices to price a new token.`;
  if (!refusal && isYoung && !yo) refusal = "New tokens can't be priced on this server yet.";

  const liquidityCap = facts && !listed(coin.id) ? facts.liquidityUsd * ONCHAIN_RULES.maxCoverOfLiquidity : null;

  const quotes: TokenQuotes["quotes"] = [];
  const grid: GridQuote[] = [];
  for (const tenor of TENORS) {
    const rule =
      refusal ??
      weekdayRule(coin.id, tenor) ??
      (isYoung && !YOUNG_TENORS.includes(tenor) ? `Tokens younger than ${YOUNG_DAYS} days get 1 or 7-day cover.` : null);
    // One simulation per length; every floor reads the same simulated returns.
    const sim = simReturns(prices, tenor);
    for (let f = FLOOR_MIN; f <= FLOOR_MAX; f++) {
      const l = layerFor(f);
      const out = quote({ prices, tenor, layer: l, tier, priors: pri, volume24hUsd: coin.volume24h, sim, minDays: isYoung ? 3 : undefined });
      if (liquidityCap !== null) out.maxCoverUsd = out.maxCoverUsd === null ? liquidityCap : Math.min(out.maxCoverUsd, liquidityCap);
      if (rule && out.ok) Object.assign(out, { ok: false, reason: rule });
      const { sample, ...rest } = out;
      grid.push({ ...rest, tenor, floorPct: f, ...l });
      const i = LAYERS.findIndex((x) => x.floorDrop === l.floorDrop && x.limitDrop === l.limitDrop);
      if (i >= 0 && (tenor === 1 || tenor === 7)) quotes.push({ ...out, sample: sample.slice(0, 400), tenor, layer: i, ...l });
    }
  }
  return {
    coin,
    tier,
    days: isYoung ? Math.floor(hourly.length / 24) : prices.length,
    history: isYoung ? hourly : hist,
    quotes,
    grid,
    plan: CG_PLAN,
    at: new Date().toISOString(),
    group: groupOf(coin.id) ?? (weekdays ? "stock" : coin.source === "onchain" ? "onchain" : null),
    young: isYoung
      ? {
          ageDays: +ageDays.toFixed(1),
          hours: hourly.length,
          bucket: ageDays < 7 ? "first week" : ageDays < 14 ? "second week" : "third or fourth week",
          tokensInStudy: yo?.tokens ?? 0,
        }
      : null,
    onchain: facts,
    refusal,
  };
}
