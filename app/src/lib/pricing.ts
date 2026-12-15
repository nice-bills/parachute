// Parachute pricing engine. Pure functions only, so any quote can be re-run from
// the same CoinGecko data and give the same number.
//
// A policy pays the fall of a token's price from the floor down to the limit:
//   payout / cover = clamp(-d1 - R, 0, d2 - d1),   R = settle / s0 - 1
// where d1 is the floor drop (e.g. 0.2) and d2 the limit drop (e.g. 0.6).
//
// Method
// 1. Filtered historical simulation (FHS). Daily log returns are divided by the
//    EWMA volatility of their day, giving shocks that keep the token's own fat
//    tails. Blocks of `h` consecutive shocks are rescaled by today's volatility
//    to simulate the next `h` days. Blocks keep crash clustering intact.
// 2. Credibility (Buhlmann). A token with 40 days of history has little evidence
//    of its own, so its expected payout is blended with the payout of its peer
//    group (same size tier, built from many tokens, dead ones included):
//      E = Z * E_token + (1 - Z) * E_peer,   Z = n / (n + k)
//    where n is the number of independent h-day windows in its history.
// 3. Underwriting rules. Code, not judgement, sets the premium and refuses
//    cover: above a 10% chance of paying the full limit there is no cover.

/** Cover length in days. */
export type Tenor = number;
/** The lengths a buyer can pick. */
export const TENORS = [1, 3, 7, 14, 30];

export type Layer = { floorDrop: number; limitDrop: number };

/** The buyer picks any whole-percent floor in this range. */
export const FLOOR_MIN = 5;
export const FLOOR_MAX = 40;
/** The floor a buyer picks, with its limit: the cover pays from the floor down to the limit. */
export const layerFor = (floorPct: number): Layer => ({
  floorDrop: floorPct / 100,
  limitDrop: Math.min(2 * floorPct + 20, 90) / 100,
});

export const LAYERS: Layer[] = [
  { floorDrop: 0.1, limitDrop: 0.4 },
  { floorDrop: 0.2, limitDrop: 0.6 },
  { floorDrop: 0.3, limitDrop: 0.8 },
];

export type Tier = "large" | "mid" | "small" | "micro";

export function tierFor(marketCapUsd: number | undefined): Tier {
  const m = marketCapUsd ?? 0;
  if (m >= 1e9) return "large";
  if (m >= 1e8) return "mid";
  if (m >= 1e7) return "small";
  return "micro";
}

/** Peer-group statistics, built by scripts/build-priors.ts from CoinGecko history. */
export type PeerStats = {
  /** expected payout fraction keyed by `${tenor}:${floorDrop}:${limitDrop}` */
  expPayout: Record<string, number>;
  /** probability any payout keyed the same way */
  pAny: Record<string, number>;
  /** probability of paying the full limit */
  pFull: Record<string, number>;
  tokens: number;
  windows: number;
};
export type Priors = {
  builtAt: string;
  source: string;
  k: Record<string, number>; // credibility constant per tenor
  tiers: Record<Tier, PeerStats>;
};

export const layerKey = (tenor: Tenor, l: Layer) => `${tenor}:${l.floorDrop}:${l.limitDrop}`;

// ---------- statistics ----------

export function logReturns(prices: number[]): number[] {
  const r: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i] > 0 && prices[i - 1] > 0) r.push(Math.log(prices[i] / prices[i - 1]));
  }
  return r;
}

/** EWMA volatility series (RiskMetrics, lambda 0.94). vol[i] is known at the end of day i. */
export function ewmaVol(returns: number[], lambda = 0.94): number[] {
  if (!returns.length) return [];
  const seed = returns.slice(0, Math.min(20, returns.length));
  let v = seed.reduce((a, x) => a + x * x, 0) / seed.length || 1e-4;
  const out: number[] = [];
  for (const r of returns) {
    v = lambda * v + (1 - lambda) * r * r;
    out.push(Math.sqrt(Math.max(v, 1e-8)));
  }
  return out;
}

export function payoutFraction(R: number, l: Layer): number {
  const x = -l.floorDrop - R;
  return Math.min(Math.max(x, 0), l.limitDrop - l.floorDrop);
}

/** Small deterministic PRNG so quotes are reproducible. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type SimResult = {
  expPayout: number;
  pAny: number;
  pFull: number;
  /** simulated h-day simple returns, for charts */
  sample: number[];
  volNow: number;
  windows: number;
};

/** Simulated h-day simple returns from filtered historical simulation. `prices` are daily closes, oldest first. */
export type SimReturns = { R: Float64Array; volNow: number; windows: number };
export function simReturns(prices: number[], tenor: Tenor, paths = 20000, seed = 7): SimReturns {
  const r = logReturns(prices);
  const vol = ewmaVol(r);
  const n = r.length;
  // Shock on day i is scaled by the volatility known the day before.
  const z: number[] = [];
  for (let i = 1; i < n; i++) z.push(r[i] / vol[i - 1]);
  const volNow = vol[n - 1] ?? 0.1;
  const h = tenor;
  const blocks = z.length - h + 1;
  if (blocks <= 0) return { R: new Float64Array(0), volNow, windows: 0 };
  const rand = mulberry32(seed);
  const R = new Float64Array(paths);
  for (let p = 0; p < paths; p++) {
    const s = Math.floor(rand() * blocks);
    let lr = 0;
    for (let j = 0; j < h; j++) lr += z[s + j] * volNow;
    R[p] = Math.exp(lr) - 1;
  }
  return { R, volNow, windows: Math.floor(n / h) };
}

/** Payout statistics of one layer over simulated returns. The same returns serve every floor. */
export function simStats(sim: SimReturns, l: Layer): SimResult {
  const { R, volNow, windows } = sim;
  if (!R.length) return { expPayout: NaN, pAny: NaN, pFull: NaN, sample: [], volNow, windows: 0 };
  const span = l.limitDrop - l.floorDrop;
  let sum = 0;
  let any = 0;
  let full = 0;
  for (let p = 0; p < R.length; p++) {
    const f = payoutFraction(R[p], l);
    sum += f;
    if (f > 0) any++;
    if (f >= span - 1e-9) full++;
  }
  const n = R.length;
  return { expPayout: sum / n, pAny: any / n, pFull: full / n, sample: Array.from(R.subarray(0, 2000)), volNow, windows };
}

/** Filtered historical simulation of h-day returns, priced for one layer. */
export function simulate(prices: number[], tenor: Tenor, l: Layer, paths = 20000, seed = 7): SimResult {
  return simStats(simReturns(prices, tenor, paths, seed), l);
}

/** Plain lognormal price for the same layer, for comparison ("textbook" pricing). */
export function lognormalPrice(prices: number[], tenor: Tenor, l: Layer, lookback = 30): { expPayout: number; pAny: number } {
  const r = logReturns(prices).slice(-lookback);
  const m = r.reduce((a, x) => a + x, 0) / Math.max(r.length, 1);
  const sd = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(r.length - 1, 1)) * Math.sqrt(tenor);
  // E[clamp(K1 - S, 0, K1 - K2)] with S = exp(X), X ~ N(-sd^2/2, sd^2), all relative to s0 = 1.
  const K1 = 1 - l.floorDrop;
  const K2 = 1 - l.limitDrop;
  const mu = -0.5 * sd * sd;
  const put = (K: number) => {
    if (sd <= 0) return Math.max(K - 1, 0);
    const d1 = (Math.log(1 / K) + mu + sd * sd) / sd;
    const d2 = d1 - sd;
    return K * ncdf(-d2) - Math.exp(mu + 0.5 * sd * sd) * ncdf(-d1);
  };
  const pAny = sd > 0 ? ncdf((Math.log(K1) - mu) / sd) : 0;
  return { expPayout: put(K1) - put(K2), pAny };
}

export function ncdf(x: number): number {
  // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

// ---------- quote ----------

export const RULES = {
  /** loading over expected payout, covers capital cost and model error */
  load: 0.3,
  /** smallest premium as a share of cover */
  minRate: 0.002,
  /** refuse when the chance of paying the full limit is above this */
  maxPFull: 0.1,
  /** refuse when the chance of any payout is above this */
  maxPAny: 0.45,
  /** need at least this many days of prices */
  minDays: 21,
  /** cover per token is capped at this share of its 24h volume */
  maxCoverOfVolume: 0.002,
};

export type QuoteInput = {
  prices: number[]; // daily closes, oldest first
  tenor: Tenor;
  layer: Layer;
  tier: Tier;
  priors?: Priors | null;
  volume24hUsd?: number;
  /** simulated returns for this tenor, shared by every floor of one token */
  sim?: SimReturns;
  /** a young token is priced on fewer days, leaning on its (youth-scaled) peers */
  minDays?: number;
};

export type QuoteOutput = {
  ok: boolean;
  reason?: string;
  rate: number; // premium as a share of cover
  expPayout: number;
  pAny: number;
  pFull: number;
  z: number; // credibility weight on the token's own history
  token: { expPayout: number; pAny: number; pFull: number; windows: number; volNow: number };
  peer?: { expPayout: number; pAny: number; pFull: number; tokens: number };
  textbook: { expPayout: number; pAny: number };
  maxCoverUsd: number | null;
  sample: number[];
};

/**
 * Peer-group payout for a layer. Priors are built for the 10%, 20% and 30% floors at
 * 1 and 7 days; a floor between two of them reads a straight line between the two.
 * Other lengths and floors outside that range have no peer, so they are priced on the
 * token's own history alone.
 */
export function peerFor(stats: PeerStats | undefined, tenor: Tenor, layer: Layer) {
  if (!stats) return undefined;
  const at = (f: number) => {
    const key = layerKey(tenor, layerFor(f));
    const e = stats.expPayout[key];
    return Number.isFinite(e) ? { expPayout: e, pAny: stats.pAny[key], pFull: stats.pFull[key] } : null;
  };
  const f = Math.round(layer.floorDrop * 100);
  const lo = Math.floor(f / 10) * 10;
  const a = at(lo);
  if (lo === f) return a ? { ...a, tokens: stats.tokens } : undefined;
  const b = at(lo + 10);
  if (!a || !b) return undefined;
  const w = (f - lo) / 10;
  const mix = (x: number, y: number) => x + (y - x) * w;
  return { expPayout: mix(a.expPayout, b.expPayout), pAny: mix(a.pAny, b.pAny), pFull: mix(a.pFull, b.pFull), tokens: stats.tokens };
}

export function quote(inp: QuoteInput): QuoteOutput {
  const { prices, tenor, layer, tier, priors } = inp;
  const sim = inp.sim ? simStats(inp.sim, layer) : simulate(prices, tenor, layer);
  const textbook = lognormalPrice(prices, tenor, layer);
  const stats = priors?.tiers?.[tier];
  let peer = peerFor(stats, tenor, layer);
  const span = layer.limitDrop - layer.floorDrop;
  // Floors outside 10-30% take the peer payout at the nearest of those floors, scaled by
  // how the token's own payout changes from there, so the price doesn't jump at 10% or 30%.
  const f = Math.round(layer.floorDrop * 100);
  const anchor = f < 10 ? 10 : f > 30 ? 30 : null;
  const pa = !peer && anchor ? peerFor(stats, tenor, layerFor(anchor)) : undefined;
  if (pa && anchor) {
    const own = inp.sim ? simStats(inp.sim, layerFor(anchor)) : simulate(prices, tenor, layerFor(anchor));
    const scale = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return 1;
      if (y > 0) return x / y;
      if (anchor === 30 && x === 0) return 0;
      return 1;
    };
    peer = {
      expPayout: Math.min(span, Math.max(0, pa.expPayout * scale(sim.expPayout, own.expPayout))),
      pAny: Math.min(1, Math.max(0, pa.pAny * scale(sim.pAny, own.pAny))),
      pFull: Math.min(1, Math.max(0, pa.pFull * scale(sim.pFull, own.pFull))),
      tokens: pa.tokens,
    };
  }
  const k = priors?.k?.[String(tenor)] ?? 12;
  const n = sim.windows;
  const z = peer && Number.isFinite(peer.expPayout) ? (n > 0 && Number.isFinite(sim.expPayout) ? n / (n + k) : 0) : 1;
  // With no windows of its own (a token a few days old), the price is its peers' alone.
  const blend = (a: number, b: number | undefined) =>
    b === undefined || !Number.isFinite(b) ? a : !Number.isFinite(a) ? b : z * a + (1 - z) * b;
  const expPayout = blend(sim.expPayout, peer?.expPayout);
  const pAny = blend(sim.pAny, peer?.pAny);
  const pFull = blend(sim.pFull, peer?.pFull);
  const rate = Math.max(expPayout * (1 + RULES.load), RULES.minRate);
  const maxCoverUsd = inp.volume24hUsd ? inp.volume24hUsd * RULES.maxCoverOfVolume : null;

  let reason: string | undefined;
  const minDays = inp.minDays ?? RULES.minDays;
  if (prices.length < minDays) reason = `Only ${prices.length} days of prices; Parachute needs ${minDays}.`;
  else if (!Number.isFinite(expPayout)) reason = "Not enough price history to simulate.";
  else if (pFull > RULES.maxPFull)
    reason = `No cover: a ${(pFull * 100).toFixed(1)}% chance of paying the full limit is above the 10% rule.`;
  else if (pAny > RULES.maxPAny)
    reason = `No cover: a ${(pAny * 100).toFixed(0)}% chance of a payout makes this a bet, not insurance.`;
  else if (rate >= span)
    reason = "No cover: the price of this floor would exceed its maximum payout.";

  return {
    ok: !reason,
    reason,
    rate,
    expPayout,
    pAny,
    pFull,
    z,
    token: { expPayout: sim.expPayout, pAny: sim.pAny, pFull: sim.pFull, windows: n, volNow: sim.volNow },
    peer,
    textbook,
    maxCoverUsd,
    sample: sim.sample,
  };
}

// ---------- young tokens ----------

/** Measured by scripts/build-youth.ts: how much more a floor pays in a token's first weeks. */
export type Youth = {
  tokens: number;
  buckets: string[];
  tenors: Record<string, Record<string, { mult: number; pAnyMult: number; windows: number }>>;
};

/** Tokens younger than this are priced as young: on hourly history and youth-scaled peers. */
export const YOUNG_DAYS = 21;
/** A young token needs at least this many hours of trading. */
export const YOUNG_MIN_HOURS = 72;
/** Young tokens get these lengths only: the youth study measured them. */
export const YOUNG_TENORS = [1, 7];

export function youthBucket(ageDays: number): string {
  return ageDays < 7 ? "0-7" : ageDays < 14 ? "7-14" : "14-30";
}

/** Peer priors scaled up for a token of this age: the peer group as it behaved in its first weeks. */
export function youthPriors(priors: Priors, tier: Tier, ageDays: number, youth: Youth): Priors {
  const base = priors.tiers[tier];
  const b = youthBucket(ageDays);
  const scaled: PeerStats = { ...base, expPayout: { ...base.expPayout }, pAny: { ...base.pAny }, pFull: { ...base.pFull } };
  for (const key of Object.keys(base.expPayout)) {
    const y = youth.tenors[key.split(":")[0]]?.[b];
    if (!y) continue;
    scaled.expPayout[key] = base.expPayout[key] * y.mult;
    scaled.pAny[key] = Math.min(1, base.pAny[key] * y.pAnyMult);
    scaled.pFull[key] = Math.min(1, base.pFull[key] * y.mult);
  }
  return { ...priors, tiers: { ...priors.tiers, [tier]: scaled } };
}

// ---------- underwriting a token CoinGecko knows only onchain ----------

export const ONCHAIN_RULES = {
  /** below this much in its pools, the settlement price is too easy to push */
  minLiquidityUsd: 50_000,
  minVolumeUsd: 50_000,
  /** above this share held by the 10 largest wallets, a few holders could crash it on purpose */
  maxTop10Pct: 60,
  /** cover is also capped at this share of the money in its pools */
  maxCoverOfLiquidity: 0.01,
};

export type RiskFacts = {
  liquidityUsd: number;
  volume24h: number;
  top10Pct: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
};

const usd = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

/** Why Parachute won't cover this token at all, or null. Every reason is read from CoinGecko's onchain data. */
export function onchainRefusal(f: RiskFacts, symbol: string): string | null {
  if (f.mintAuthority) return `${symbol}'s creator can still mint more of it, so its price could be pushed down on purpose.`;
  if (f.freezeAuthority) return `${symbol}'s creator can freeze holders' tokens, so it can't be covered.`;
  if (f.top10Pct !== null && f.top10Pct > ONCHAIN_RULES.maxTop10Pct)
    return `The 10 largest wallets hold ${Math.round(f.top10Pct)}% of ${symbol}, enough to crash it on purpose.`;
  if (f.liquidityUsd < ONCHAIN_RULES.minLiquidityUsd)
    return `Only ${usd(f.liquidityUsd)} sits in ${symbol}'s pools, too little to settle on a fair price.`;
  if (f.volume24h < ONCHAIN_RULES.minVolumeUsd)
    return `${symbol} traded only ${usd(f.volume24h)} today, too little to settle on a fair price.`;
  return null;
}

// ---------- settlement ----------

/** Time-weighted average of hourly prices in [from, to] (unix ms). */
export function twap(points: [number, number][], from: number, to: number): number | null {
  const pts = points.filter((p) => p[0] >= from && p[0] <= to).sort((a, b) => a[0] - b[0]);
  if (!pts.length) return null;
  if (pts.length === 1) return pts[0][1];
  let area = 0;
  for (let i = 1; i < pts.length; i++) area += ((pts[i][1] + pts[i - 1][1]) / 2) * (pts[i][0] - pts[i - 1][0]);
  const dt = pts[pts.length - 1][0] - pts[0][0];
  return dt > 0 ? area / dt : pts[pts.length - 1][1];
}

/** Settlement window: the last 6 hours before a 1-day expiry, the last 24 hours before a longer one. */
export const settleWindowMs = (tenor: Tenor) => (tenor <= 1 ? 6 : 24) * 3_600_000;

// ---------- selling cover back ----------

/** What the vault keeps when it buys cover back: it pays 85% of the cover's value now. */
export const SELLBACK = { pay: 0.85, minUsd: 0.01 };

/** Price of a put spread (floor F, limit L) on one token at spot S, lognormal, no drift, daily vol over days. */
export function putSpread(S: number, F: number, L: number, vol: number, days: number) {
  const intrinsic = Math.min(Math.max(F - S, 0), F - L);
  const sd = vol * Math.sqrt(Math.max(days, 0));
  if (sd < 1e-6) return intrinsic;
  const put = (K: number) => {
    const d1 = (Math.log(S / K) + 0.5 * sd * sd) / sd;
    return K * ncdf(-(d1 - sd)) - S * ncdf(-d1);
  };
  return Math.min(Math.max(put(F) - put(L), 0), F - L);
}

export type SellBackInput = {
  cover: number; // USD
  premium: number; // USD
  s0: number;
  floor: number;
  limit: number;
  start: number; // unix seconds
  expiry: number;
  now: number;
  spot: number;
  history: [number, number][]; // daily closes
};
export type SellBackOutput =
  | { ok: false; reason: string }
  | { ok: true; offer: number; value: number; vol: number; daysLeft: number; capped: boolean; inWindow: false };

/**
 * The buyback price for an open policy, from the token's price now and its own recent volatility.
 * The vault pays 85% of that value. If the price hasn't fallen since you bought, you get back at
 * most the unused share of the premium, so buying and selling straight back never makes money.
 * In the settlement window the price is already being averaged, so cover can't be sold then.
 */
export function sellBackPrice(i: SellBackInput): SellBackOutput {
  if (i.now >= i.expiry) return { ok: false, reason: "It has ended. Settle it instead." };
  const totalDays = (i.expiry - i.start) / 86_400;
  const daysLeft = (i.expiry - i.now) / 86_400;
  const tenor = Math.round(totalDays) as Tenor;
  if ((i.expiry - i.now) * 1000 <= settleWindowMs(tenor))
    return { ok: false, reason: `It's in its last ${tenor <= 1 ? 6 : 24} hours, when the settlement price is being averaged. It settles at the end.` };
  if (!(i.spot > 0) || !(i.s0 > 0) || !(totalDays > 0)) return { ok: false, reason: "No price for this token right now." };
  const r = logReturns(i.history.slice(-91).map((p) => p[1]));
  if (r.length < 7) return { ok: false, reason: "Not enough recent prices to value it." };
  const ewma = ewmaVol(r).at(-1)!;
  const recent = r.slice(-30);
  const sd = Math.sqrt(recent.reduce((a, x) => a + x * x, 0) / recent.length);
  const vol = Math.max(ewma, sd);
  const tokens = i.cover / i.s0;
  const maxPayout = tokens * (i.floor - i.limit);
  const value = tokens * putSpread(i.spot, i.floor, i.limit, vol, daysLeft);
  const valueAtStart = tokens * putSpread(i.s0, i.floor, i.limit, vol, daysLeft);
  let offer = SELLBACK.pay * value;
  let capped = false;
  const unused = i.premium * Math.min(1, daysLeft / totalDays);
  const intrinsic = Math.min(maxPayout, Math.max(0, (i.floor - i.spot) / i.s0) * i.cover);
  // Cap smoothly using the model's own delta from s0 (paying 85% of unused premium + 85% of
  // model value gain, floored at 85% of intrinsic) so immediate buy-and-sell-back cannot profit
  // on flat prices or small dips when recent vol exceeds the purchase model.
  const deltaValue = Math.max(0, value - valueAtStart);
  const smoothCap = Math.max(SELLBACK.pay * intrinsic, SELLBACK.pay * (unused + deltaValue));
  if (offer > smoothCap) {
    offer = smoothCap;
    capped = true;
  }
  offer = Math.min(offer, maxPayout);
  offer = Math.floor(offer * 1e6) / 1e6;
  if (offer < SELLBACK.minUsd) return { ok: false, reason: "It's worth less than a cent right now." };
  return { ok: true, offer, value, vol, daysLeft, capped, inWindow: false };
}

// ---------- borrowing with no liquidation ----------
// Lock tokens, get USDC now, repay the same USDC by a date to get the tokens back. Nothing is
// sold if the price drops: if the tokens end up worth less than the loan, the borrower can keep
// the USDC and the vault keeps the tokens. That walk-away right is a put from the break-even
// price down to zero, so the fee is priced like Parachute cover on the layer from (1 - LTV) to 100%.
export const LOAN = {
  ltvs: [30, 40, 50],
  days: [7, 14, 30],
  /** the borrower has this long after the due date to repay */
  graceDays: 1,
  /** loading over the expected loss, for capital cost and model error */
  load: 0.3,
  /** the smallest fee for the walk-away right, as a share of the loan */
  minRate: 0.002,
  /** what the vault earns on USDC it lends out, per year */
  fundingApr: 0.05,
  /** refuse when the chance the tokens end below the loan is above this */
  maxPAny: 0.25,
  minUsd: 5,
  maxUsd: 10_000,
};

export type LoanInput = { prices: number[]; collateralUsd: number; ltvPct: number; days: number; maxUsd: number | null };
export type LoanOutput =
  | { ok: true; ltvPct: number; days: number; principal: number; fee: number; get: number; pAny: number; expLoss: number; apr: number; breakEven: number }
  | { ok: false; ltvPct: number; days: number; reason: string };

/** Price one loan. `breakEven` is the price drop (as a share) at which the tokens are worth exactly the loan. */
export function loanPrice(i: LoanInput, sim?: SimReturns): LoanOutput {
  const { ltvPct, days } = i;
  const ltv = ltvPct / 100;
  if (i.prices.length < RULES.minDays) return { ok: false, ltvPct, days, reason: "Not enough price history to lend against it." };
  const principal = Math.floor(i.collateralUsd * ltv * 100) / 100;
  if (principal < LOAN.minUsd) return { ok: false, ltvPct, days, reason: `Loans start at $${LOAN.minUsd}.` };
  const cap = Math.min(LOAN.maxUsd, i.maxUsd ?? LOAN.maxUsd);
  if (principal > cap) return { ok: false, ltvPct, days, reason: `Loans against this token are capped at $${Math.floor(cap).toLocaleString()}, set by its trading volume.` };
  // The borrower can walk away until the grace period ends, so price the right over the whole time.
  const s = sim ?? simReturns(i.prices, days + LOAN.graceDays);
  const st = simStats(s, { floorDrop: 1 - ltv, limitDrop: 1 });
  if (!Number.isFinite(st.expPayout)) return { ok: false, ltvPct, days, reason: "Not enough price history to lend against it." };
  if (st.pAny > LOAN.maxPAny) return { ok: false, ltvPct, days, reason: `The price fell this far in ${Math.round(st.pAny * 100)}% of past windows. Try borrowing less.` };
  const expLoss = i.collateralUsd * st.expPayout;
  const walkAway = Math.max(expLoss * (1 + LOAN.load), principal * LOAN.minRate);
  const funding = principal * LOAN.fundingApr * (days / 365);
  const fee = Math.ceil((walkAway + funding) * 100) / 100;
  if (fee >= principal / 2) return { ok: false, ltvPct, days, reason: "The fee would be too large a share of the loan." };
  return { ok: true, ltvPct, days, principal, fee, get: principal - fee, pAny: st.pAny, expLoss, apr: (fee / (principal - fee)) * (365 / days), breakEven: 1 - ltv };
}

/** Every LTV and length for one amount of collateral. */
export function loanGrid(prices: number[], collateralUsd: number, maxUsd: number | null): LoanOutput[] {
  const out: LoanOutput[] = [];
  for (const days of LOAN.days) {
    const sim = prices.length >= RULES.minDays ? simReturns(prices, days + LOAN.graceDays) : undefined;
    for (const ltvPct of LOAN.ltvs) out.push(loanPrice({ prices, collateralUsd, ltvPct, days, maxUsd }, sim));
  }
  return out;
}
