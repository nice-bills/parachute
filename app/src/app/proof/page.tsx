"use client";
import { useEffect, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer, Legend, CartesianGrid } from "recharts";
import Attribution from "@/components/Attribution";

type Book = { policies: number; premiums: number; claims: number; lossRatio: number; pnl: number };
type Cal = { decile: number; predicted: number; actual: number; n: number };
type Proof = {
  builtAt: string;
  source: string;
  method: string;
  survivorship: string;
  tokens: { id: string; symbol: string; tier: string; days: number }[];
  observations: number;
  books: Record<string, { textbook: Book; fhs: Book; parachute: Book; parachuteDeclined: number }>;
  fairPriceRatio: Record<string, { tb: number; fhs: number; para: number }>;
  duels: { textbookVsParachute: { tb: Book; para: Book }; fhsVsParachute: { fhs: Book; para: Book } };
  calibrationPAny: Cal[];
  calibrationPayout: { textbook: Cal[]; fhs: Cal[]; parachute: Cal[] };
};

const C = { tb: "#64748b", fhs: "#38bdf8", para: "#f97316", actual: "#e2e8f0" };
const GROUP_LABEL: Record<string, string> = {
  all: "All",
  "1d": "1-day",
  "7d": "7-day",
  large: "Large caps",
  mid: "Mid caps",
  small: "Small caps",
  micro: "Micro caps",
};
const pc = (x: number, d = 2) => `${(x * 100).toFixed(d)}%`;

function CalChart({ title, rows, color }: { title: string; rows: Cal[]; color: string }) {
  const data = rows.map((r) => ({ decile: r.decile, predicted: r.predicted * 100, actual: r.actual * 100 }));
  return (
    <div className="card">
      <h3 className="text-sm font-semibold text-white mb-1">{title}</h3>
      <p className="text-[11px] text-slate-400 mb-3">Expected payout per $1 of cover, by riskiness decile</p>
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ left: -12, right: 4, top: 4, bottom: 0 }}>
            <CartesianGrid stroke="#1e293b" vertical={false} />
            <XAxis dataKey="decile" tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} unit="%" />
            <Tooltip
              contentStyle={{ background: "#0b1020", border: "1px solid #334155", fontSize: 12 }}
              formatter={(v) => `${Number(v).toFixed(3)}%`}
              labelFormatter={(l) => `Decile ${l}`}
            />
            <Bar dataKey="predicted" name="Charged for (no load)" fill={color} isAnimationActive={false} />
            <Bar dataKey="actual" name="Actually paid out" fill={C.actual} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function DuelCard({ title, a, aName, b }: { title: string; a: Book; aName: string; b: Book }) {
  const row = (name: string, x: Book, color: string) => (
    <tr className="border-t border-white/5">
      <td className="py-1.5" style={{ color }}>{name}</td>
      <td className="num text-right">{x.policies.toLocaleString()}</td>
      <td className="num text-right">${x.premiums.toFixed(2)}</td>
      <td className="num text-right">${x.claims.toFixed(2)}</td>
      <td className="num text-right">{pc(x.lossRatio, 0)}</td>
      <td className={`num text-right ${x.pnl >= 0 ? "text-emerald-400" : "text-red-400"}`}>${x.pnl.toFixed(2)}</td>
    </tr>
  );
  return (
    <div className="card">
      <h3 className="text-sm font-semibold text-white mb-2">{title}</h3>
      <table className="w-full text-xs text-slate-300">
        <thead className="text-slate-500">
          <tr>
            <th className="text-left font-normal">Seller</th>
            <th className="text-right font-normal">Sold</th>
            <th className="text-right font-normal">Premiums</th>
            <th className="text-right font-normal">Claims</th>
            <th className="text-right font-normal">Loss ratio</th>
            <th className="text-right font-normal">Profit</th>
          </tr>
        </thead>
        <tbody>
          {row(aName, a, aName === "Textbook" ? C.tb : C.fhs)}
          {row("Parachute", b, C.para)}
        </tbody>
      </table>
    </div>
  );
}

export default function ProofPage() {
  const [p, setP] = useState<Proof | null>(null);
  useEffect(() => {
    fetch("/proof.json")
      .then((r) => r.json())
      .then(setP)
      .catch(() => undefined);
  }, []);
  if (!p) return <div className="text-slate-400 text-sm">Loading the backtest…</div>;

  const fair = ["all", "1d", "7d", "micro", "small", "mid", "large"].map((g) => ({
    group: GROUP_LABEL[g],
    tb: p.fairPriceRatio[g].tb,
    fhs: p.fairPriceRatio[g].fhs,
    para: p.fairPriceRatio[g].para,
  }));
  const tiers = p.tokens.reduce<Record<string, number>>((m, t) => ((m[t.tier] = (m[t.tier] ?? 0) + 1), m), {});
  const all = p.books.all;
  const micro = p.books.micro;
  const microCheaper = 1 - micro.parachute.premiums / micro.textbook.premiums;

  return (
    <div className="space-y-8">
      <section className="space-y-3 max-w-3xl">
        <p className="text-xs uppercase tracking-widest text-orange-400">Proof</p>
        <h1 className="text-3xl font-semibold tracking-tight text-white">Are the prices right? We checked a year of real crashes.</h1>
        <p className="text-slate-300">
          We priced {p.observations.toLocaleString()} past floors on {p.tokens.length} Solana tokens, one day at a time, using only the
          prices that were known on that day. Then we looked at what each token actually did and counted what every policy would have
          paid. Three pricing methods were run side by side on the same days:
        </p>
        <ul className="text-sm text-slate-300 space-y-1">
          <li>
            <span style={{ color: C.tb }}>■</span> <b>Textbook</b>: the bell-curve model most option calculators use, with 30-day volatility.
          </li>
          <li>
            <span style={{ color: C.fhs }}>■</span> <b>Plain history</b>: replay the token&apos;s own past moves, scaled to today&apos;s volatility.
          </li>
          <li>
            <span style={{ color: C.para }}>■</span> <b>Parachute</b>: the same replay, blended with how similar tokens crashed, weighted by how
            much history the token has.
          </li>
        </ul>
      </section>

      <section className="grid md:grid-cols-3 gap-4">
        <div className="card">
          <p className="text-xs text-slate-400">Paid out vs. priced (1.00 is perfect)</p>
          <p className="num text-3xl font-semibold text-orange-400 mt-1">{p.fairPriceRatio.all.para.toFixed(2)}</p>
          <p className="text-xs text-slate-400 mt-1">
            Textbook {p.fairPriceRatio.all.tb.toFixed(2)} · plain history {p.fairPriceRatio.all.fhs.toFixed(2)}
          </p>
        </div>
        <div className="card">
          <p className="text-xs text-slate-400">Micro caps: cheaper than the textbook price</p>
          <p className="num text-3xl font-semibold text-orange-400 mt-1">{pc(microCheaper, 0)}</p>
          <p className="text-xs text-slate-400 mt-1">and the vault still made money on them ({pc(micro.parachute.lossRatio, 0)} paid back)</p>
        </div>
        <div className="card">
          <p className="text-xs text-slate-400">Vault profit over the year, every policy sold</p>
          <p className="num text-3xl font-semibold text-emerald-400 mt-1">${all.parachute.pnl.toFixed(0)}</p>
          <p className="text-xs text-slate-400 mt-1">
            on {all.parachute.policies.toLocaleString()} policies of $1 each, after the 30% load
          </p>
        </div>
      </section>

      <section className="card">
        <h2 className="font-semibold text-white">Paid out divided by what each method said it would pay</h2>
        <p className="text-xs text-slate-400 mb-4">
          Below 1.00 means the method expected more crashes than happened, so buyers overpaid. Parachute sits closest to 1.00 overall and in
          every group except large caps.
        </p>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={fair} margin={{ left: -12, right: 8, top: 4, bottom: 0 }}>
              <CartesianGrid stroke="#1e293b" vertical={false} />
              <XAxis dataKey="group" tick={{ fill: "#94a3b8", fontSize: 11 }} />
              <YAxis domain={[0, 1.2]} tick={{ fill: "#94a3b8", fontSize: 11 }} />
              <Tooltip contentStyle={{ background: "#0b1020", border: "1px solid #334155", fontSize: 12 }} formatter={(v) => Number(v).toFixed(2)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <ReferenceLine y={1} stroke="#e2e8f0" strokeDasharray="4 4" />
              <Bar dataKey="tb" name="Textbook" fill={C.tb} isAnimationActive={false} />
              <Bar dataKey="fhs" name="Plain history" fill={C.fhs} isAnimationActive={false} />
              <Bar dataKey="para" name="Parachute" fill={C.para} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-white">Does the price follow the risk?</h2>
        <p className="text-sm text-slate-300 max-w-3xl">
          Each method&apos;s quotes are sorted from calmest to riskiest and split into ten groups. In the calm half, the textbook charges
          nothing while real payouts still happen. In the riskiest group it charges more than twice what was paid. Parachute&apos;s bars
          track the real payouts across all ten.
        </p>
        <div className="grid md:grid-cols-3 gap-4">
          <CalChart title="Textbook" rows={p.calibrationPayout.textbook} color={C.tb} />
          <CalChart title="Plain history" rows={p.calibrationPayout.fhs} color={C.fhs} />
          <CalChart title="Parachute" rows={p.calibrationPayout.parachute} color={C.para} />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-white">Head to head: buyers always pick the cheaper quote</h2>
        <p className="text-sm text-slate-300 max-w-3xl">
          Here two vaults compete and every buyer takes whichever price is lower, which is the worst case for a seller. Against plain history,
          Parachute earns more than twice as much. Against the textbook, both vaults end in profit. The textbook vault earns more, because the
          buyers it keeps are the ones it overcharges, while Parachute&apos;s buyers pay close to fair.
        </p>
        <div className="grid md:grid-cols-2 gap-4">
          <DuelCard title="Parachute vs. plain history" a={p.duels.fhsVsParachute.fhs} aName="Plain history" b={p.duels.fhsVsParachute.para} />
          <DuelCard title="Parachute vs. textbook" a={p.duels.textbookVsParachute.tb} aName="Textbook" b={p.duels.textbookVsParachute.para} />
        </div>
      </section>

      <section className="card text-sm text-slate-300 space-y-2">
        <h2 className="font-semibold text-white">What this test can&apos;t show</h2>
        <p>
          <b>Survivorship.</b> {p.survivorship}
        </p>
        <p>
          <b>Large caps.</b> Only {tiers.large ?? 0} tokens are large enough for that group, so its peer prior is thin and Parachute charges about
          twice what large caps paid out. That is the safe side of wrong, and it shrinks as more history comes in.
        </p>
        <p>
          <b>Refusals.</b> Parachute declined {all.parachuteDeclined} of {p.observations.toLocaleString()} quotes, mostly micro caps where the risk
          passed its limits (a full payout more likely than 10%, or any payout more likely than 45%).
        </p>
        <p className="text-xs text-slate-500">
          Method: {p.method}. Tokens: {tiers.micro ?? 0} micro, {tiers.small ?? 0} small, {tiers.mid ?? 0} mid, {tiers.large ?? 0} large. Built{" "}
          {new Date(p.builtAt).toUTCString()}. Rerun with <code>npm run backtest</code>.
        </p>
      </section>

      <Attribution what={`Backtest prices (${p.source})`} />
    </div>
  );
}
