import { quotesFor, GridQuote } from "./market";
import { ONCHAIN_RULES } from "../pricing";

// The free crash-risk check: how risky a token is to hold this week, in plain words,
// from the same CoinGecko data and simulations that price Parachute's floors. No wallet needed.

export type Level = "Low" | "Medium" | "High" | "Very high";
export type RiskReport = {
  coin: { id: string; symbol: string; name: string; image: string; mint: string | null; price: number; change24h: number | null; marketCap: number; volume24h: number };
  level: Level;
  /** one sentence that sums it up */
  summary: string;
  days: number;
  /** chance it ends the period more than X% lower */
  drops: { pct: number; chance: number }[];
  worst: { pct: number; endedOn: number } | null;
  signs: { good: boolean; text: string }[];
  floor: { coverUsd: number; floorPct: number; days: number; costUsd: number; upToUsd: number } | null;
  noFloor: string | null;
  basedOn: string;
  at: string;
};

const usd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`);
const oneIn = (p: number) => (p >= 0.5 ? `${Math.round(p * 100)}%` : p >= 0.01 ? `about 1 in ${Math.max(2, Math.round(1 / p))}` : "less than 1 in 100");

/** The worst stretch of `days` days in the price history, as a fall from start to end. */
function worstStretch(history: [number, number][], days: number, hourly: boolean) {
  const step = hourly ? days * 24 : days;
  let worst: { pct: number; endedOn: number } | null = null;
  for (let i = step; i < history.length; i++) {
    const r = history[i][1] / history[i - step][1] - 1;
    if (!worst || r < -worst.pct / 100) worst = { pct: Math.round(-r * 1000) / 10, endedOn: history[i][0] };
  }
  return worst && worst.pct > 0 ? worst : null;
}

export async function riskReport(q: string): Promise<RiskReport> {
  const t = await quotesFor(q.trim());
  const c = t.coin;
  const days = t.young ? 1 : 7;
  const at = (f: number): GridQuote | undefined => t.grid.find((g) => g.tenor === days && g.floorPct === f);
  const drops = [10, 20, 30].map((pct) => ({ pct, chance: Math.max(0, Math.min(1, at(pct)?.pAny ?? NaN)) })).filter((d) => Number.isFinite(d.chance));
  const p20 = drops.find((d) => d.pct === 20)?.chance ?? 0;

  const signs: RiskReport["signs"] = [];
  const f = t.onchain;
  if (f) {
    if (f.mintAuthority) signs.push({ good: false, text: "Someone can still make more of this token, which would dilute holders." });
    else signs.push({ good: true, text: "Nobody can make more of this token." });
    if (f.freezeAuthority) signs.push({ good: false, text: "Someone can freeze wallets that hold it, so holders might not be able to sell." });
    else signs.push({ good: true, text: "Nobody can freeze wallets that hold it." });
    if (f.top10Pct !== null)
      signs.push(
        f.top10Pct > ONCHAIN_RULES.maxTop10Pct
          ? { good: false, text: `The 10 biggest wallets hold ${Math.round(f.top10Pct)}% of it. A few sellers could crash the price.` }
          : { good: true, text: `The 10 biggest wallets hold ${Math.round(f.top10Pct)}% of it.` },
      );
    signs.push(
      f.liquidityUsd < ONCHAIN_RULES.minLiquidityUsd
        ? { good: false, text: `Only ${usd(f.liquidityUsd)} sits in its trading pools, so a single big sale moves the price a lot.` }
        : { good: true, text: `${usd(f.liquidityUsd)} sits in its trading pools.` },
    );
  }
  if (t.young) signs.push({ good: false, text: `It is only ${t.young.ageDays} days old. New tokens swing much more than older ones.` });
  if (c.volume24h < ONCHAIN_RULES.minVolumeUsd) signs.push({ good: false, text: `Only ${usd(c.volume24h)} of it traded in the last day.` });

  const bad = signs.filter((s) => !s.good).length;
  let level: Level = p20 < 0.03 ? "Low" : p20 < 0.1 ? "Medium" : p20 < 0.25 ? "High" : "Very high";
  if (t.refusal || bad >= 2) level = "Very high";
  else if (bad === 1 && (level === "Low" || level === "Medium")) level = level === "Low" ? "Medium" : "High";

  const period = days === 1 ? "a day" : "a week";
  const howOften = p20 >= 0.5 ? `about ${Math.round(p20 * 100)}% of the time` : `${oneIn(p20)} times`;
  const summary =
    drops.length > 0
      ? `In ${period}, ${c.symbol} ends more than 20% lower ${howOften}, going by how it has moved before.`
      : `There isn't enough price history to say how often ${c.symbol} falls.`;

  // What a floor would cost: $100 of cover, a 20% floor, for the same period.
  const fq = at(20);
  const coverUsd = 100;
  const floor = fq?.ok ? { coverUsd, floorPct: 20, days, costUsd: Math.round(fq.rate * coverUsd * 100) / 100, upToUsd: Math.round(coverUsd * (fq.limitDrop - fq.floorDrop) * 100) / 100 } : null;

  return {
    coin: { id: c.id, symbol: c.symbol, name: c.name, image: c.image, mint: c.mint, price: c.price, change24h: c.change24h, marketCap: c.marketCap, volume24h: c.volume24h },
    level, summary, days, drops,
    worst: worstStretch(t.history, days, !!t.young),
    signs,
    floor,
    noFloor: floor ? null : (t.refusal ?? fq?.reason ?? "Parachute can't price a floor on this token."),
    basedOn: t.young ? `${t.young.hours} hours of prices, plus how other new tokens moved` : `${t.days} days of CoinGecko prices${f ? " and its onchain pools and holders" : ""}`,
    at: t.at,
  };
}
