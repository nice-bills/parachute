// Walk-forward backtest of Parachute pricing on CoinGecko history.
// Every quote at day t uses only prices up to day t; the payout is read from day t+h.
// Compares three ways to price the same cover:
//   textbook  : lognormal with 30-day volatility (what a naive put calculator does)
//   fhs       : filtered historical simulation on the token's own history
//   parachute : fhs blended with its peer tier (credibility), the live engine
// Peer priors at day t come only from the OTHER half of the tokens and only from
// windows that ended by day t, so nothing leaks from the future or from the token itself.
import fs from "node:fs";
import path from "node:path";
import { useFileCache } from "./file-cache";
import { marketsByCategory, dailyPrices, MarketRow } from "../src/lib/coingecko";
import { LAYERS, Layer, Tenor, Tier, tierFor, simulate, lognormalPrice, payoutFraction, RULES, layerKey } from "../src/lib/pricing";

// eslint-disable-next-line react-hooks/rules-of-hooks
useFileCache();
const PER_TIER = Number(process.env.PER_TIER ?? 25);
const PATHS = 3000;
const K: Record<Tenor, number> = { 1: 60, 7: 20 };
const OUT = path.resolve(__dirname, "../public/proof.json");

type Tok = { id: string; symbol: string; name: string; tier: Tier; fold: 0 | 1; prices: number[]; t0: number };
type Obs = {
  tok: string; tier: Tier; tenor: Tenor; layer: string; t: number;
  realized: number; hit: boolean; full: boolean;
  tb: number; fhs: number; para: number; paraPAny: number; paraPFull: number; declined: boolean;
};

async function universe(): Promise<MarketRow[]> {
  const rows: MarketRow[] = [];
  for (const cat of ["solana-meme-coins", "solana-ecosystem"]) {
    for (const page of [1, 2]) {
      try { rows.push(...(await marketsByCategory(cat, page))); } catch (e) { console.error(cat, page, (e as Error).message); }
    }
  }
  const seen = new Set<string>();
  return rows.filter((r) => r.market_cap > 0 && !seen.has(r.id) && seen.add(r.id) && !/usd|stable|wrapped|staked/i.test(r.name));
}

(async () => {
  const rows = await universe();
  const byTier: Record<Tier, MarketRow[]> = { large: [], mid: [], small: [], micro: [] };
  for (const r of rows) byTier[tierFor(r.market_cap)].push(r);
  const pick = (Object.keys(byTier) as Tier[]).flatMap((t) => byTier[t].slice(0, PER_TIER + 8));
  console.log("universe", rows.length, "picked", pick.length, Object.fromEntries(Object.entries(byTier).map(([k, v]) => [k, v.length])));

  const toks: Tok[] = [];
  for (const [i, r] of pick.entries()) {
    try {
      const p = await dailyPrices(r.id);
      const prices = p.map((x) => x[1]).filter((x) => x > 0);
      const lr = prices.slice(1).map((x, j) => Math.log(x / prices[j]));
      const sd = Math.sqrt(lr.reduce((a, x) => a + x * x, 0) / Math.max(lr.length, 1));
      // Stablecoins, yield tokens and gold barely move; they are not what Parachute covers.
      const tier = tierFor(r.market_cap);
      if (sd < 0.012) { console.log("\n skip (not volatile):", r.id); continue; }
      if (toks.filter((t) => t.tier === tier).length >= PER_TIER) continue;
      if (prices.length >= 60) toks.push({ id: r.id, symbol: r.symbol, name: r.name, tier: tierFor(r.market_cap), fold: (i % 2) as 0 | 1, prices, t0: p[0][0] });
      process.stdout.write(".");
    } catch (e) { console.error("\n", r.id, (e as Error).message); }
  }
  console.log("\ntokens with history", toks.length);

  // Realized payouts for every window, used to build peer priors.
  const realizedAt = (tok: Tok, t: number, h: Tenor, l: Layer) => payoutFraction(tok.prices[t + h] / tok.prices[t] - 1, l);

  // Peer prior for a token at day t: mean realized payout of the other fold's same-tier tokens,
  // over windows that ended by t. Falls back to all tiers when too few windows.
  const ORDER: Tier[] = ["large", "mid", "small", "micro"];
  const near = (a: Tier, b: Tier) => Math.abs(ORDER.indexOf(a) - ORDER.indexOf(b)) <= 1;
  function peer(tok: Tok, t: number, h: Tenor, l: Layer) {
    let sum = 0, any = 0, full = 0, n = 0;
    const span = l.limitDrop - l.floorDrop;
    const sameCount = toks.filter((o) => o.fold !== tok.fold && o.tier === tok.tier).length;
    for (const scope of sameCount >= 8 ? ["tier", "near", "all"] : ["near", "all"]) {
      for (const o of toks) {
        if (o.fold === tok.fold) continue;
        if (scope === "tier" && o.tier !== tok.tier) continue;
        if (scope === "near" && !near(o.tier, tok.tier)) continue;
        // align by calendar day
        const off = Math.round((tok.t0 - o.t0) / 86_400_000);
        const end = Math.min(t + off, o.prices.length - 1);
        for (let s = 0; s + h <= end; s += h) {
          const f = realizedAt(o, s, h, l);
          sum += f; if (f > 0) any++; if (f >= span - 1e-9) full++; n++;
        }
      }
      if (n >= 200) break;
      sum = any = full = n = 0;
    }
    return n ? { e: sum / n, pAny: any / n, pFull: full / n, n } : null;
  }

  const obs: Obs[] = [];
  for (const tok of toks) {
    for (const tenor of [1, 7] as Tenor[]) {
      const step = tenor === 1 ? 3 : 7;
      for (let t = RULES.minDays + 9; t + tenor < tok.prices.length; t += step) {
        const hist = tok.prices.slice(0, t + 1);
        for (const l of LAYERS) {
          const sim = simulate(hist, tenor, l, PATHS, t);
          const tb = lognormalPrice(hist, tenor, l).expPayout;
          const pr = peer(tok, t, tenor, l);
          const z = pr ? sim.windows / (sim.windows + K[tenor]) : 1;
          const mix = (a: number, b?: number) => (b === undefined ? a : z * a + (1 - z) * b);
          const para = mix(sim.expPayout, pr?.e);
          const pAny = mix(sim.pAny, pr?.pAny);
          const pFull = mix(sim.pFull, pr?.pFull);
          const realized = realizedAt(tok, t, tenor, l);
          obs.push({
            tok: tok.id, tier: tok.tier, tenor, layer: layerKey(tenor, l), t,
            realized, hit: realized > 0, full: realized >= l.limitDrop - l.floorDrop - 1e-9,
            tb, fhs: sim.expPayout, para, paraPAny: pAny, paraPFull: pFull,
            declined: pFull > RULES.maxPFull || pAny > RULES.maxPAny,
          });
        }
      }
    }
    process.stdout.write("+");
  }
  console.log("\nobservations", obs.length);

  // ---- scoring ----
  const rate = (e: number) => Math.max(e * (1 + RULES.load), RULES.minRate);
  type Book = { n: number; premium: number; paid: number; worst: number; weekly: Record<number, number> };
  const book = (sel: (o: Obs) => number | null): Book => {
    const b: Book = { n: 0, premium: 0, paid: 0, worst: 0, weekly: {} };
    for (const o of obs) {
      const e = sel(o); if (e === null) continue;
      const prem = rate(e); b.n++; b.premium += prem; b.paid += o.realized;
      b.worst = Math.max(b.worst, o.realized - prem);
    }
    return b;
  };
  const summarize = (b: Book) => ({ policies: b.n, premiums: +b.premium.toFixed(2), claims: +b.paid.toFixed(2), lossRatio: +(b.paid / b.premium).toFixed(3), pnl: +(b.premium - b.paid).toFixed(2) });
  const groups: Record<string, (o: Obs) => boolean> = {
    all: () => true, "7d": (o) => o.tenor === 7, "1d": (o) => o.tenor === 1,
    large: (o) => o.tier === "large", mid: (o) => o.tier === "mid", small: (o) => o.tier === "small", micro: (o) => o.tier === "micro",
  };
  const books: Record<string, unknown> = {};
  for (const [g, f] of Object.entries(groups)) {
    books[g] = {
      textbook: summarize(book((o) => (f(o) ? o.tb : null))),
      fhs: summarize(book((o) => (f(o) ? o.fhs : null))),
      parachute: summarize(book((o) => (f(o) && !o.declined ? o.para : null))),
      parachuteDeclined: obs.filter((o) => f(o) && o.declined).length,
    };
  }

  // Fair-price ratio: total paid out over total expected payout, with no loading.
  // 1.00 means the model priced risk exactly; below 1 it overcharged, above 1 it gave cover away.
  const fair: Record<string, Record<string, number>> = {};
  for (const [g, f] of Object.entries(groups)) {
    const sel = obs.filter(f);
    const real = sel.reduce((a, o) => a + o.realized, 0);
    fair[g] = Object.fromEntries((["tb", "fhs", "para"] as const).map((k) => [k, +(real / sel.reduce((a, o) => a + o[k], 0)).toFixed(3)]));
  }

  // Two vaults side by side. A buyer sees both prices and buys from the cheaper one,
  // which is what happens on any open market. Each vault keeps what it sold.
  const duel = (a: "tb" | "fhs", b: "para") => {
    const res = { [a]: { policies: 0, premiums: 0, claims: 0 }, [b]: { policies: 0, premiums: 0, claims: 0 } } as Record<string, { policies: number; premiums: number; claims: number }>;
    for (const o of obs) {
      const ra = rate(o[a]);
      const rb = o.declined ? Infinity : rate(o[b]);
      const k = ra < rb ? a : rb < ra ? b : null;
      if (!k) continue;
      const r = res[k];
      r.policies++; r.premiums += Math.min(ra, rb); r.claims += o.realized;
    }
    return Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { ...v, premiums: +v.premiums.toFixed(2), claims: +v.claims.toFixed(2), pnl: +(v.premiums - v.claims).toFixed(2), lossRatio: +(v.claims / v.premiums).toFixed(3) }]));
  };
  const duels = { textbookVsParachute: duel("tb", "para"), fhsVsParachute: duel("fhs", "para") };

  // Calibration: predicted chance of any payout vs how often it happened, by decile.
  const calib = (key: "paraPAny") => {
    const s = [...obs].sort((a, b) => a[key] - b[key]);
    const out = [];
    for (let d = 0; d < 10; d++) {
      const part = s.slice(Math.floor((d * s.length) / 10), Math.floor(((d + 1) * s.length) / 10));
      if (!part.length) continue;
      out.push({ decile: d + 1, predicted: +(part.reduce((a, o) => a + o[key], 0) / part.length).toFixed(4), actual: +(part.filter((o) => o.hit).length / part.length).toFixed(4), n: part.length });
    }
    return out;
  };
  // Same for expected payout, model by model.
  const calibE = (key: "tb" | "fhs" | "para") => {
    const s = [...obs].sort((a, b) => a[key] - b[key]);
    const out = [];
    for (let d = 0; d < 10; d++) {
      const part = s.slice(Math.floor((d * s.length) / 10), Math.floor(((d + 1) * s.length) / 10));
      out.push({ decile: d + 1, predicted: +(part.reduce((a, o) => a + o[key], 0) / part.length).toFixed(5), actual: +(part.reduce((a, o) => a + o.realized, 0) / part.length).toFixed(5), n: part.length });
    }
    return out;
  };

  const result = {
    builtAt: new Date().toISOString(),
    source: "CoinGecko API: /coins/markets (categories solana-meme-coins, solana-ecosystem) and /coins/{id}/market_chart daily closes, 365 days",
    method: "walk-forward; quote at day t uses prices up to t only; peer priors from the other half of tokens, windows ended by t",
    survivorship: "Universe is tokens CoinGecko lists today. Delisted tokens need the paid inactive-coins list, so this run understates crashes.",
    tokens: toks.map((t) => ({ id: t.id, symbol: t.symbol, tier: t.tier, days: t.prices.length })),
    observations: obs.length,
    books,
    fairPriceRatio: fair,
    duels,
    unit: "each policy is $1 of cover; premiums and claims are in dollars",
    calibrationPAny: calib("paraPAny"),
    calibrationPayout: { textbook: calibE("tb"), fhs: calibE("fhs"), parachute: calibE("para") },
  };
  // Priors for the live engine: every token, every non-overlapping window of the year.
  const priors: Record<string, unknown> = {};
  for (const tier of ORDER) {
    const own = toks.filter((o) => o.tier === tier);
    const pool = own.length >= 8 ? own : toks.filter((o) => near(o.tier, tier));
    const st = { expPayout: {} as Record<string, number>, pAny: {} as Record<string, number>, pFull: {} as Record<string, number>, tokens: pool.length, windows: 0 };
    for (const tenor of [1, 7] as Tenor[]) for (const l of LAYERS) {
      let sum = 0, any = 0, full = 0, n = 0;
      for (const o of pool) for (let s0 = 0; s0 + tenor < o.prices.length; s0 += tenor) {
        const f = realizedAt(o, s0, tenor, l); sum += f; if (f > 0) any++; if (f >= l.limitDrop - l.floorDrop - 1e-9) full++; n++;
      }
      const k = layerKey(tenor, l);
      st.expPayout[k] = sum / n; st.pAny[k] = any / n; st.pFull[k] = full / n; st.windows = Math.max(st.windows, n);
    }
    priors[tier] = st;
  }
  fs.writeFileSync(path.resolve(__dirname, "../public/priors.json"), JSON.stringify({ builtAt: new Date().toISOString(), source: "CoinGecko daily closes, " + toks.length + " Solana tokens", k: { "1": K[1], "7": K[7] }, tiers: priors }, null, 1));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.log(JSON.stringify({ fair, duels }, null, 1));
})();
