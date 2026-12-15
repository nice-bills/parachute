import { Explore, ExploreRow } from "./server/explore";
import { Group } from "./universe";

export type VixRegime = "Calm" | "Normal" | "Elevated" | "Extreme";

export type VixGroupStats = {
  group: Group;
  label: string;
  count: number;
  vix: number;          // annualized crash-implied/realized vol score (VIX scale, e.g. 94.2)
  medianCost7d10: number; // median $ per $1,000 for 7d -10% cover
  medianPAny7d10: number; // median 7d -10% crash probability (0..1)
  worstWeek: number | null;
};

export type VixPoint = {
  day: number; // negative days from today, e.g. -22..0
  meme: number | null;
  major: number | null;
  stock: number | null;
};

export type VixTokenRow = {
  id: string;
  symbol: string;
  name: string;
  image: string;
  mint: string | null;
  group: Group;
  price: number;
  change24h: number | null;
  vix: number;
  cost7d10: number; // $ per $1,000
  pAny7d10: number;
  paidWeeks: number;
  totalWeeks: number;
};

export type VixSummary = {
  at: string;
  headline: number;       // Long-Tail VIX (median across Solana memes & mid-caps, VIX scale)
  delta7d: number | null; // change in LT-VIX vs 7 days ago
  regime: VixRegime;
  summary: string;
  memeToStockRatio: number | null;
  groups: VixGroupStats[];
  series: VixPoint[];
  tokens: VixTokenRow[];
};

const GROUP_LABEL: Record<Group, string> = {
  meme: "Solana Memes",
  major: "Solana Majors",
  stock: "Tokenized Stocks",
  rwa: "Tokenized Gold",
};

function median(vals: number[]): number {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Annualized realized volatility (VIX scale: 100 = 100% annualized) over a price slice. */
function realizedVix(prices: number[]): number | null {
  const rets: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i - 1] > 0 && prices[i] > 0) {
      rets.push(Math.log(prices[i] / prices[i - 1]));
    }
  }
  if (rets.length < 4) return null;
  const mean = rets.reduce((a, x) => a + x, 0) / rets.length;
  const variance = rets.reduce((a, x) => a + (x - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance * 365) * 100;
}

/**
 * Derive a VIX-scale tail-risk score for a token from its 30-day realized CoinGecko volatility
 * blended with its empirical 7-day -10% Parachute floor cost (so both realized movement and
 * 1-year empirical tail fatness are reflected).
 */
function tokenVix(row: ExploreRow): number {
  const rv = realizedVix(row.spark);
  // Empirically, a 7d -10% put spread priced at rate `r` maps smoothly onto annualized vol scale:
  // ~2.5% weekly cost ≈ 100% ann. vol, ~0.4% ≈ 25% ann. vol.
  const costRate = row.rate7[0] ?? 0;
  const impliedFromCost = Math.min(240, Math.max(8, Math.sqrt(Math.max(0, costRate) * 365_000) * 1.05));
  if (rv === null) return Math.round(impliedFromCost * 10) / 10;
  const blended = 0.55 * rv + 0.45 * impliedFromCost;
  return Math.round(blended * 10) / 10;
}

export function regimeFor(vix: number): VixRegime {
  if (vix < 45) return "Calm";
  if (vix < 75) return "Normal";
  if (vix < 110) return "Elevated";
  return "Extreme";
}

export function computeVix(explore: Explore): VixSummary {
  const tokens: VixTokenRow[] = explore.rows
    .map((r) => ({
      id: r.id,
      symbol: r.symbol,
      name: r.name,
      image: r.image,
      mint: r.mint,
      group: r.group,
      price: r.price,
      change24h: r.change24h,
      vix: tokenVix(r),
      cost7d10: Math.round((r.rate7[0] ?? 0) * 1000 * 100) / 100,
      pAny7d10: r.pAny7[0] ?? 0,
      paidWeeks: r.paid,
      totalWeeks: r.weeks,
    }))
    .sort((a, b) => b.cost7d10 - a.cost7d10);

  const order: Group[] = ["meme", "major", "stock", "rwa"];
  const groups: VixGroupStats[] = order
    .map((g) => {
      const items = tokens.filter((t) => t.group === g);
      const raw = explore.rows.filter((r) => r.group === g);
      const worsts = raw.map((r) => r.week?.R).filter((x): x is number => typeof x === "number");
      return {
        group: g,
        label: GROUP_LABEL[g],
        count: items.length,
        vix: Math.round(median(items.map((x) => x.vix)) * 10) / 10,
        medianCost7d10: Math.round(median(items.map((x) => x.cost7d10)) * 100) / 100,
        medianPAny7d10: Math.round(median(items.map((x) => x.pAny7d10)) * 1000) / 1000,
        worstWeek: worsts.length ? Math.min(...worsts) : null,
      };
    })
    .filter((g) => g.count > 0);

  // Rolling 7-day realized VIX series across the last 23 days of the 30-day CoinGecko sparkline
  const win = 8; // 8 prices = 7 daily log returns
  const maxLen = Math.min(...explore.rows.map((r) => r.spark.length).filter((n) => n >= win), 30);
  const series: VixPoint[] = [];
  if (Number.isFinite(maxLen) && maxLen >= win) {
    for (let end = win; end <= maxLen; end++) {
      const byGroup = (g: Group) => {
        const vals = explore.rows
          .filter((r) => r.group === g && r.spark.length >= maxLen)
          .map((r) => {
            const offset = r.spark.length - maxLen;
            return realizedVix(r.spark.slice(offset + end - win, offset + end));
          })
          .filter((x): x is number => x !== null);
        return vals.length ? Math.round(median(vals) * 10) / 10 : null;
      };
      series.push({
        day: end - maxLen,
        meme: byGroup("meme"),
        major: byGroup("major"),
        stock: byGroup("stock"),
      });
    }
  }

  const memeGroup = groups.find((g) => g.group === "meme");
  const stockGroup = groups.find((g) => g.group === "stock");
  const headline = memeGroup?.vix ?? Math.round(median(tokens.map((t) => t.vix)) * 10) / 10;
  const regime = regimeFor(headline);
  const latestSeriesMeme = series.at(-1)?.meme ?? null;
  const weekAgoSeriesMeme = series.length >= 8 ? series[series.length - 8]?.meme ?? null : null;
  const delta7d =
    latestSeriesMeme !== null && weekAgoSeriesMeme !== null
      ? Math.round((latestSeriesMeme - weekAgoSeriesMeme) * 10) / 10
      : null;

  const memeToStockRatio =
    memeGroup && stockGroup && stockGroup.medianCost7d10 > 0
      ? Math.round((memeGroup.medianCost7d10 / stockGroup.medianCost7d10) * 10) / 10
      : null;

  const summary = memeGroup
    ? `Protecting $1,000 of a typical Solana memecoin for 7 days (−10% floor) costs $${memeGroup.medianCost7d10.toFixed(2)} today${
        memeToStockRatio ? ` — ${memeToStockRatio.toFixed(1)}× more than tokenized stocks` : ""
      }.`
    : `Live 7-day crash protection pricing across ${tokens.length} Solana tokens.`;

  return {
    at: explore.at,
    headline,
    delta7d,
    regime,
    summary,
    memeToStockRatio,
    groups,
    series,
    tokens,
  };
}
