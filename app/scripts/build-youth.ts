// How much riskier a token is in its first weeks of trading, measured from CoinGecko history.
// Reads the backtest's cached CoinGecko daily closes (data/cache), keeps tokens whose history
// starts inside the year (so day 0 is their first CoinGecko price), and compares the payout a
// floor would have made in windows starting at each age with windows starting after day 60.
// Writes public/youth.json, which prices cover on tokens younger than 21 days.
import fs from "node:fs";
import path from "node:path";
import { layerFor, payoutFraction } from "../src/lib/pricing";

const dir = path.resolve(__dirname, "../../data/cache");
const now = Date.now();
const BUCKETS = [
  { id: "0-7", lo: 0, hi: 7 },
  { id: "7-14", lo: 7, hi: 14 },
  { id: "14-30", lo: 14, hi: 30 },
];
const LATER = 60;
const FLOORS = [10, 20, 30];
const TENORS = [1, 7];

const tokens: number[][] = [];
for (const f of fs.readdirSync(dir)) {
  let d: { prices?: [number, number][] };
  try {
    d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  } catch {
    continue;
  }
  const p = (d.prices ?? []).filter((x) => x[1] > 0);
  if (p.length < LATER + 30) continue;
  if ((now - p[0][0]) / 86_400_000 > 355) continue; // listed before the window: day 0 isn't its first day
  tokens.push(p.map((x) => x[1]));
}

const out: Record<string, Record<string, { mult: number; pAnyMult: number; windows: number }>> = {};
for (const h of TENORS) {
  out[h] = {};
  const stat = (lo: number, hi: number) => {
    let pay = 0, any = 0, n = 0;
    for (const ps of tokens)
      for (let i = lo; i < Math.min(hi, ps.length - h); i++) {
        const R = ps[i + h] / ps[i] - 1;
        for (const f of FLOORS) {
          const v = payoutFraction(R, layerFor(f));
          pay += v;
          any += v > 0 ? 1 : 0;
          n++;
        }
      }
    return { pay: pay / n, any: any / n, n: n / FLOORS.length };
  };
  const later = stat(LATER, 1e9);
  for (const b of BUCKETS) {
    const s = stat(b.lo, b.hi);
    out[h][b.id] = { mult: +(s.pay / later.pay).toFixed(3), pAnyMult: +(s.any / later.any).toFixed(3), windows: s.n };
  }
}
const res = {
  builtAt: new Date().toISOString(),
  source: `CoinGecko daily closes of ${tokens.length} Solana tokens first priced in the last year`,
  method: `payout in windows starting at each age, divided by payout in windows starting after day ${LATER}, same tokens, floors 10/20/30`,
  tokens: tokens.length,
  buckets: BUCKETS.map((b) => b.id),
  tenors: out,
};
fs.writeFileSync(path.resolve(__dirname, "../public/youth.json"), JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
