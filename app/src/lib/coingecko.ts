// CoinGecko API client used by the quote server, the settlement signer and the backtest.
//
// Key handling: the key only ever comes from the environment.
//   COINGECKO_API_KEY  -> paid plan (Analyst), https://pro-api.coingecko.com, header x-cg-pro-api-key
//   COINGECKO_DEMO_KEY -> free Demo plan, https://api.coingecko.com, header x-cg-demo-api-key
//   neither            -> keyless public API (low rate limit, no onchain OHLCV)

export type PricePoint = [number, number]; // [unix ms, USD price]

const PRO = process.env.COINGECKO_API_KEY;
const DEMO = process.env.COINGECKO_DEMO_KEY;

export const CG_PLAN: "pro" | "demo" | "public" = PRO ? "pro" : DEMO ? "demo" : "public";
const BASE = PRO ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
const HEADERS: Record<string, string> = PRO
  ? { "x-cg-pro-api-key": PRO }
  : DEMO
    ? { "x-cg-demo-api-key": DEMO }
    : {};

// Keyless allows only a few calls a minute, so space them out.
const MIN_GAP_MS = CG_PLAN === "pro" ? 130 : CG_PLAN === "demo" ? 2100 : 6500;
let last = 0;
let chain: Promise<unknown> = Promise.resolve();

type Cache = { get(k: string): unknown | undefined; set(k: string, v: unknown): void };
let cache: Cache | null = null;
export function setCache(c: Cache) {
  cache = c;
}

/** One CoinGecko call. Every call made is recorded so the UI can show its sources. */
export async function cg<T = unknown>(path: string, opts: { ttlKey?: string; retries?: number } = {}): Promise<T> {
  const key = opts.ttlKey ?? path;
  const hit = cache?.get(key);
  if (hit !== undefined) return hit as T;
  const run = async () => {
    const wait = Math.max(0, last + MIN_GAP_MS - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const res = await fetch(BASE + path, {
      headers: { accept: "application/json", ...HEADERS },
      signal: AbortSignal.timeout(10_000),
    });
    return res;
  };
  const isBatch = Boolean(process.env.CG_BATCH);
  let tries = isBatch ? (opts.retries ?? 4) : Math.min(opts.retries ?? 1, 1);
  const retryDelayMs = isBatch ? 30_000 : 1_500;
  for (;;) {
    const p = chain.then(run);
    chain = p.catch(() => undefined);
    const res = await p;
    if (res.status === 429 && tries-- > 0) {
      await new Promise((r) => setTimeout(r, retryDelayMs));
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (body as { status?: { error_message?: string } })?.status?.error_message ?? res.statusText;
      throw new CgError(res.status, `${path}: ${msg}`);
    }
    cache?.set(key, body);
    return body as T;
  }
}

export class CgError extends Error {
  constructor(
    public status: number,
    msg: string,
  ) {
    super(msg);
  }
}

// ---------- coins (CEX-listed long tail, works keyless) ----------

export type CoinRef = { id: string; symbol: string; name: string; image?: string; mint?: string };

const NATIVE_SOL_MINT = "So11111111111111111111111111111111111111112";
const finiteNum = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export async function coinByMint(mint: string): Promise<CoinRef | null> {
  if (mint === NATIVE_SOL_MINT) return { id: "solana", symbol: "sol", name: "Solana", mint };
  try {
    const c = await cg<{ id: string; symbol: string; name: string; image?: { small?: string } }>(
      `/coins/solana/contract/${encodeURIComponent(mint)}?localization=false&tickers=false&community_data=false&developer_data=false`,
      { retries: 1 },
    );
    return { id: c.id, symbol: c.symbol, name: c.name, image: c.image?.small, mint };
  } catch (e) {
    if (e instanceof CgError && e.status === 404) return null;
    throw e;
  }
}

/** Daily closes for up to `days` days (CoinGecko returns daily points for days > 90). */
export async function dailyPrices(coinId: string, days = 365): Promise<PricePoint[]> {
  const r = await cg<{ prices: PricePoint[] }>(
    `/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${days}&interval=daily`,
  );
  return dedupeDaily(r.prices);
}

/** Hourly prices for the last `days` days (2 to 90 gives hourly points). */
export async function hourlyPrices(coinId: string, days = 2): Promise<PricePoint[]> {
  const r = await cg<{ prices: PricePoint[] }>(`/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${days}`);
  return r.prices;
}

/** Hourly prices between two unix-second timestamps (used to settle at a past expiry). */
export async function rangePrices(coinId: string, from: number, to: number): Promise<PricePoint[]> {
  const r = await cg<{ prices: PricePoint[] }>(
    `/coins/${encodeURIComponent(coinId)}/market_chart/range?vs_currency=usd&from=${from}&to=${to}`,
  );
  return r.prices;
}

export type MarketRow = {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  market_cap: number;
  total_volume: number;
  price_change_percentage_24h: number | null;
};

export async function marketsByCategory(category: string, page = 1, perPage = 250): Promise<MarketRow[]> {
  return cg<MarketRow[]>(
    `/coins/markets?vs_currency=usd&category=${encodeURIComponent(category)}&order=market_cap_desc&per_page=${perPage}&page=${page}`,
  );
}


export type SearchHit = { id: string; name: string; symbol: string; market_cap_rank: number | null; thumb: string };
export async function search(query: string): Promise<SearchHit[]> {
  const r = await cg<{ coins: SearchHit[] }>(`/search?query=${encodeURIComponent(query)}`);
  return r.coins;
}

export type CoinDetail = {
  id: string;
  symbol: string;
  name: string;
  image: string;
  mint: string | null;
  price: number;
  marketCap: number;
  volume24h: number;
  change24h: number | null;
};
export async function coinDetail(id: string, opts: { fresh?: boolean } = {}): Promise<CoinDetail> {
  type Raw = {
    id: string; symbol: string; name: string; image?: { small?: string };
    platforms?: Record<string, string>;
    market_data?: {
      current_price?: { usd?: number };
      market_cap?: { usd?: number };
      total_volume?: { usd?: number };
      price_change_percentage_24h?: number | null;
    };
  };
  const d = await cg<Raw>(
    `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&community_data=false&developer_data=false&sparkline=false`,
    opts.fresh ? { ttlKey: `fresh:coin:${id}` } : {},
  );
  const mint = d.platforms?.solana || (d.id === "solana" ? NATIVE_SOL_MINT : null);
  const rawChange = d.market_data?.price_change_percentage_24h;
  return {
    id: d.id,
    symbol: (d.symbol ?? "").toUpperCase(),
    name: d.name,
    image: d.image?.small ?? "",
    mint,
    price: finiteNum(d.market_data?.current_price?.usd),
    marketCap: finiteNum(d.market_data?.market_cap?.usd),
    volume24h: finiteNum(d.market_data?.total_volume?.usd),
    change24h: typeof rawChange === "number" && Number.isFinite(rawChange) ? rawChange : null,
  };
}

// ---------- onchain (any Solana token; needs a key) ----------

export type PoolInfo = {
  address: string;
  name: string;
  dex: string;
  reserveUsd: number;
  volume24hUsd: number;
  priceUsd: number;
  createdAt: string | null;
};

export async function topPools(mint: string): Promise<PoolInfo[]> {
  const r = await cg<{
    data: {
      attributes: {
        address: string;
        name: string;
        reserve_in_usd?: string | null;
        volume_usd?: { h24?: string | null };
        base_token_price_usd?: string | null;
        pool_created_at: string | null;
      };
      relationships: { dex: { data: { id: string } } };
    }[];
  }>(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`);
  return (r.data ?? []).map((p) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    dex: p.relationships?.dex?.data?.id ?? "",
    reserveUsd: finiteNum(p.attributes.reserve_in_usd),
    volume24hUsd: finiteNum(p.attributes.volume_usd?.h24),
    priceUsd: finiteNum(p.attributes.base_token_price_usd),
    createdAt: p.attributes.pool_created_at,
  }));
}

/** Daily or hourly OHLCV for one pool, oldest first. Price is the close in USD of `token`
 * (the mint we cover), so a pool where it is the quote side reads the right way up. */
export async function poolOhlcv(
  pool: string,
  timeframe: "day" | "hour",
  limit = 365,
  beforeTs?: number,
  token?: string,
): Promise<PricePoint[]> {
  const q = `limit=${limit}&currency=usd${beforeTs ? `&before_timestamp=${beforeTs}` : ""}${token ? `&token=${encodeURIComponent(token)}` : ""}`;
  const r = await cg<{ data: { attributes: { ohlcv_list: number[][] } } }>(
    `/onchain/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/${encodeURIComponent(timeframe)}?${q}`,
  );
  return r.data.attributes.ohlcv_list
    .map((c) => [c[0] * 1000, c[4]] as PricePoint)
    .filter((p) => p[1] > 0)
    .sort((a, b) => a[0] - b[0]);
}

export type OnchainPrice = { price: number; marketCap: number | null; volume24h: number; reserveUsd: number; lastTrade: number | null };

/** Price, 24h volume, market cap and liquidity for up to 30 Solana mints in one call. */
export async function onchainPrices(mints: string[], opts: { fresh?: boolean } = {}): Promise<Record<string, OnchainPrice>> {
  if (!mints.length) return {};
  type M = Record<string, string | null>;
  const joined = mints.map((m) => encodeURIComponent(m)).join(",");
  const r = await cg<{
    data: { attributes: { token_prices: M; market_cap_usd?: M; h24_volume_usd?: M; total_reserve_in_usd?: M; last_trade_timestamp?: M } };
  }>(
    `/onchain/simple/networks/solana/token_price/${joined}?include_market_cap=true&mcap_fdv_fallback=true&include_24hr_vol=true&include_total_reserve_in_usd=true`,
    { ttlKey: `${opts.fresh ? "fresh:" : ""}onchain-price:${mints.join(",")}` },
  );
  const a = r.data.attributes;
  // Keys come back as given, but match case-insensitively to be safe.
  const pick = (m: M | undefined, k: string) => {
    if (!m) return null;
    const hit = Object.keys(m).find((x) => x.toLowerCase() === k.toLowerCase());
    return hit ? m[hit] : null;
  };
  const out: Record<string, OnchainPrice> = {};
  for (const k of mints) {
    const price = Number(pick(a.token_prices, k));
    if (!(price > 0)) continue;
    const mc = Number(pick(a.market_cap_usd, k));
    const lt = Number(pick(a.last_trade_timestamp, k));
    out[k] = {
      price,
      marketCap: mc > 0 ? mc : null,
      volume24h: finiteNum(pick(a.h24_volume_usd, k)),
      reserveUsd: finiteNum(pick(a.total_reserve_in_usd, k)),
      lastTrade: lt > 0 ? lt * 1000 : null,
    };
  }
  return out;
}

export type OnchainTokenRow = { mint: string; symbol: string; name: string; image?: string; price: number; volume24h: number; reserveUsd: number; marketCap: number | null };

/** Name, price, volume and liquidity for up to 30 Solana mints in one call. */
export async function tokensMulti(mints: string[]): Promise<OnchainTokenRow[]> {
  if (!mints.length) return [];
  const joined = mints.map((m) => encodeURIComponent(m)).join(",");
  const r = await cg<{
    data: {
      attributes: {
        address: string; name: string; symbol: string; image_url?: string | null; price_usd: string | null;
        total_reserve_in_usd?: string | null; volume_usd?: { h24?: string | null }; market_cap_usd?: string | null; fdv_usd?: string | null;
      };
    }[];
  }>(`/onchain/networks/solana/tokens/multi/${joined}`);
  return (r.data ?? [])
    .map((d) => {
      const a = d.attributes;
      const mc = Number(a.market_cap_usd ?? a.fdv_usd);
      return {
        mint: a.address,
        symbol: (a.symbol ?? "").toUpperCase(),
        name: a.name,
        image: a.image_url && !/missing/.test(a.image_url) ? a.image_url : undefined,
        price: finiteNum(a.price_usd),
        volume24h: finiteNum(a.volume_usd?.h24),
        reserveUsd: finiteNum(a.total_reserve_in_usd),
        marketCap: mc > 0 ? mc : null,
      };
    })
    .filter((t) => t.price > 0);
}

export type TokenInfo = {
  symbol: string;
  name: string;
  image?: string;
  holders?: number;
  top10Pct?: number;
  mintAuthority?: string | null;
  freezeAuthority?: string | null;
  gtScore?: number;
};

/** CoinGecko's onchain data says "no" for an authority that was given up; anything else names who holds it. */
const authority = (v: string | null | undefined) => (!v || /^(no|none|null|false)$/i.test(v.trim()) ? null : v);

export async function tokenInfo(mint: string): Promise<TokenInfo> {
  const r = await cg<{
    data: {
      attributes: {
        symbol: string;
        name: string;
        image_url?: string;
        holders?: { count?: number; distribution_percentage?: { top_10?: string } };
        mint_authority?: string | null;
        freeze_authority?: string | null;
        gt_score?: number;
      };
    };
  }>(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/info`);
  const a = r.data.attributes;
  return {
    symbol: a.symbol,
    name: a.name,
    image: a.image_url,
    holders: a.holders?.count,
    top10Pct: a.holders?.distribution_percentage?.top_10 ? Number(a.holders.distribution_percentage.top_10) : undefined,
    mintAuthority: authority(a.mint_authority),
    freezeAuthority: authority(a.freeze_authority),
    gtScore: a.gt_score,
  };
}

// ---------- helpers ----------

/** Keep one point per UTC day (the last one), oldest first. */
export function dedupeDaily(points: PricePoint[]): PricePoint[] {
  const byDay = new Map<number, PricePoint>();
  for (const p of points) byDay.set(Math.floor(p[0] / 86_400_000), p);
  return [...byDay.values()].sort((a, b) => a[0] - b[0]).filter((p) => p[1] > 0);
}
