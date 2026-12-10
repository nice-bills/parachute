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

export type Tenor = 1 | 7;

export type Layer = { floorDrop: number; limitDrop: number };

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

/** Filtered historical simulation of h-day returns. `prices` are daily closes, oldest first. */
export function simulate(prices: number[], tenor: Tenor, l: Layer, paths = 20000, seed = 7): SimResult {
  const r = logReturns(prices);
  const vol = ewmaVol(r);
  const n = r.length;
  // Shock on day i is scaled by the volatility known the day before.
  const z: number[] = [];
  for (let i = 1; i < n; i++) z.push(r[i] / vol[i - 1]);
  const volNow = vol[n - 1] ?? 0.1;
  const h = tenor;
  const blocks = z.length - h + 1;
  const rand = mulberry32(seed);
  let sum = 0;
  let any = 0;
  let full = 0;
  const sample: number[] = [];
  const span = l.limitDrop - l.floorDrop;
  if (blocks <= 0) return { expPayout: NaN, pAny: NaN, pFull: NaN, sample, volNow, windows: 0 };
  for (let p = 0; p < paths; p++) {
    const s = Math.floor(rand() * blocks);
    let lr = 0;
    for (let j = 0; j < h; j++) lr += z[s + j] * volNow;
    const R = Math.exp(lr) - 1;
    const f = payoutFraction(R, l);
    sum += f;
    if (f > 0) any++;
    if (f >= span - 1e-9) full++;
    if (p < 2000) sample.push(R);
  }
  return { expPayout: sum / paths, pAny: any / paths, pFull: full / paths, sample, volNow, windows: Math.floor(n / h) };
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

export function quote(inp: QuoteInput): QuoteOutput {
  const { prices, tenor, layer, tier, priors } = inp;
  const sim = simulate(prices, tenor, layer);
  const textbook = lognormalPrice(prices, tenor, layer);
  const key = layerKey(tenor, layer);
  const peerStats = priors?.tiers?.[tier];
  const peer = peerStats
    ? {
        expPayout: peerStats.expPayout[key],
        pAny: peerStats.pAny[key],
        pFull: peerStats.pFull[key],
        tokens: peerStats.tokens,
      }
    : undefined;
  const k = priors?.k?.[String(tenor)] ?? 12;
  const n = sim.windows;
  const z = peer && Number.isFinite(peer.expPayout) ? n / (n + k) : 1;
  const blend = (a: number, b: number | undefined) => (b === undefined || !Number.isFinite(b) ? a : z * a + (1 - z) * b);
  const expPayout = blend(sim.expPayout, peer?.expPayout);
  const pAny = blend(sim.pAny, peer?.pAny);
  const pFull = blend(sim.pFull, peer?.pFull);
  const rate = Math.max(expPayout * (1 + RULES.load), RULES.minRate);
  const maxCoverUsd = inp.volume24hUsd ? inp.volume24hUsd * RULES.maxCoverOfVolume : null;

  let reason: string | undefined;
  if (prices.length < RULES.minDays) reason = `Only ${prices.length} days of prices; Parachute needs ${RULES.minDays}.`;
  else if (!Number.isFinite(expPayout)) reason = "Not enough price history to simulate.";
  else if (pFull > RULES.maxPFull)
    reason = `No cover: a ${(pFull * 100).toFixed(1)}% chance of paying the full limit is above the 10% rule.`;
  else if (pAny > RULES.maxPAny)
    reason = `No cover: a ${(pAny * 100).toFixed(0)}% chance of a payout makes this a bet, not insurance.`;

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

/** Settlement window: the last 6 hours before a 1-day expiry, the last 24 hours before a 7-day one. */
export const settleWindowMs = (tenor: Tenor) => (tenor === 1 ? 6 : 24) * 3_600_000;
