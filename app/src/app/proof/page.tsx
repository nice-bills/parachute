"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
  Legend,
  CartesianGrid,
} from "recharts";
import Attribution from "@/components/Attribution";
import More from "@/components/More";

type Book = {
  policies: number;
  premiums: number;
  claims: number;
  lossRatio: number;
  pnl: number;
};
type Cal = { decile: number; predicted: number; actual: number; n: number };
type Proof = {
  builtAt: string;
  source: string;
  method: string;
  survivorship: string;
  tokens: { id: string; symbol: string; tier: string; days: number }[];
  observations: number;
  books: Record<
    string,
    { textbook: Book; fhs: Book; parachute: Book; parachuteDeclined: number }
  >;
  fairPriceRatio: Record<string, { tb: number; fhs: number; para: number }>;
  duels: {
    textbookVsParachute: { tb: Book; para: Book };
    fhsVsParachute: { fhs: Book; para: Book };
  };
  calibrationPAny: Cal[];
  calibrationPayout: { textbook: Cal[]; fhs: Cal[]; parachute: Cal[] };
};

const C = { tb: "#71717a", fhs: "#a1a1aa", para: "#f97316", actual: "#e4e4e7" };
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

function CalChart({
  title,
  rows,
  color,
}: {
  title: string;
  rows: Cal[];
  color: string;
}) {
  const data = rows.map((r) => ({
    decile: r.decile,
    predicted: r.predicted * 100,
    actual: r.actual * 100,
  }));
  return (
    <div className="card">
      <h3 className="text-sm font-medium text-white mb-1">{title}</h3>
      <p className="text-[11px] text-zinc-400 mb-3">
        Expected payout per $1 of cover, by riskiness decile
      </p>
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ left: -12, right: 4, top: 4, bottom: 0 }}
          >
            <CartesianGrid stroke="#27272a" vertical={false} />
            <XAxis dataKey="decile" tick={{ fill: "#a1a1aa", fontSize: 11 }} />
            <YAxis tick={{ fill: "#a1a1aa", fontSize: 11 }} unit="%" />
            <Tooltip
              contentStyle={{
                background: "#0e0f12",
                border: "1px solid #3f3f46",
                fontSize: 12,
              }}
              formatter={(v) => `${Number(v).toFixed(3)}%`}
              labelFormatter={(l) => `Decile ${l}`}
            />
            <Bar
              dataKey="predicted"
              name="Charged for (no load)"
              fill={color}
              isAnimationActive={false}
            />
            <Bar
              dataKey="actual"
              name="Actually paid out"
              fill={C.actual}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function DuelCard({
  title,
  a,
  aName,
  b,
}: {
  title: string;
  a: Book;
  aName: string;
  b: Book;
}) {
  const row = (name: string, x: Book, color: string) => (
    <tr className="border-t border-white/5">
      <td className="py-1.5" style={{ color }}>
        {name}
      </td>
      <td className="num text-right">{x.policies.toLocaleString()}</td>
      <td className="num text-right">${x.premiums.toFixed(2)}</td>
      <td className="num text-right">${x.claims.toFixed(2)}</td>
      <td className="num text-right">{pc(x.lossRatio, 0)}</td>
      <td
        className={`num text-right ${x.pnl >= 0 ? "text-emerald-400" : "text-red-400"}`}
      >
        ${x.pnl.toFixed(2)}
      </td>
    </tr>
  );
  return (
    <div className="card">
      <h3 className="text-sm font-medium text-white mb-2">{title}</h3>
      <table className="w-full text-xs text-zinc-300">
        <thead className="text-zinc-500">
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
  if (!p)
    return <div className="text-zinc-400 text-sm">Loading the backtest…</div>;

  const fair = ["all", "1d", "7d", "micro", "small", "mid", "large"].map(
    (g) => ({
      group: GROUP_LABEL[g],
      tb: p.fairPriceRatio[g].tb,
      para: p.fairPriceRatio[g].para,
    }),
  );
  const tiers = p.tokens.reduce<Record<string, number>>(
    (m, t) => ((m[t.tier] = (m[t.tier] ?? 0) + 1), m),
    {},
  );
  const all = p.books.all;
  const micro = p.books.micro;
  const microCheaper = 1 - micro.parachute.premiums / micro.textbook.premiums;

  return (
    <div className="space-y-8">
      <section className="max-w-2xl space-y-3">
        <h1 className="text-3xl md:text-4xl font-medium tracking-tight text-white">
          Are the prices right?
        </h1>
        <p className="text-lg text-zinc-400">
          We priced {p.observations.toLocaleString()} past floors on{" "}
          {p.tokens.length} tokens, using only what was known each day, then
          checked what really happened.
        </p>
      </section>

      <section className="card grid gap-6 md:grid-cols-[1fr_1.6fr] md:items-center">
        <div className="space-y-4">
          <div>
            <div className="text-xs text-zinc-400">
              How close the price was to what paid out (1.00 is perfect)
            </div>
            <div className="mt-2 flex items-baseline gap-6">
              <div>
                <div className="text-5xl font-medium text-orange-400 num">
                  {p.fairPriceRatio.all.para.toFixed(2)}
                </div>
                <div className="text-sm text-zinc-300">Parachute</div>
              </div>
              <div>
                <div className="text-3xl font-medium text-zinc-500 num">
                  {p.fairPriceRatio.all.tb.toFixed(2)}
                </div>
                <div className="text-sm text-zinc-500">Textbook model</div>
              </div>
            </div>
          </div>
          <p className="text-sm text-zinc-400">
            The textbook model overcharged most buyers. Parachute charged micro
            caps {pc(microCheaper, 0)} less, and the vault still made money.
          </p>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={fair}
              margin={{ left: -20, right: 4, top: 4, bottom: 0 }}
            >
              <CartesianGrid stroke="#27272a" vertical={false} />
              <XAxis
                dataKey="group"
                tick={{ fill: "#a1a1aa", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                domain={[0, 1.2]}
                ticks={[0, 0.5, 1]}
                tick={{ fill: "#a1a1aa", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                contentStyle={{
                  background: "#0e0f12",
                  border: "1px solid #3f3f46",
                  fontSize: 12,
                }}
                formatter={(v) => Number(v).toFixed(2)}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <ReferenceLine y={1} stroke="#e4e4e7" strokeDasharray="4 4" />
              <Bar
                dataKey="tb"
                name="Textbook"
                fill={C.tb}
                isAnimationActive={false}
              />
              <Bar
                dataKey="para"
                name="Parachute"
                fill={C.para}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="space-y-3">
        <More label="How the three methods work">
          <ul className="text-sm text-zinc-300 space-y-2">
            <li>
              <span style={{ color: C.tb }}>■</span> <b>Textbook</b>: the
              bell-curve model most option calculators use, with 30-day
              volatility.
            </li>
            <li>
              <span style={{ color: C.fhs }}>■</span> <b>Plain history</b>:
              replay the token&apos;s own past moves, scaled to today&apos;s
              volatility. Scored {p.fairPriceRatio.all.fhs.toFixed(2)}.
            </li>
            <li>
              <span style={{ color: C.para }}>■</span> <b>Parachute</b>: the
              same replay, blended with how similar tokens crashed, weighted by
              how much history the token has.
            </li>
          </ul>
          <p className="mt-4 text-sm text-zinc-400">
            Over the year the vault made ${all.parachute.pnl.toFixed(0)} on{" "}
            {all.parachute.policies.toLocaleString()} policies of $1 each, after
            its 30% margin.
          </p>
        </More>

        <More label="Does the price follow the risk?">
          <p className="mb-4 max-w-3xl text-sm text-zinc-400">
            Quotes sorted from calmest to riskiest, in ten groups. In the calm
            half, the textbook charges nothing while payouts still happen. In
            the riskiest group it charges more than twice what was paid.
            Parachute&apos;s bars track the real payouts.
          </p>
          <div className="grid md:grid-cols-3 gap-4">
            <CalChart
              title="Textbook"
              rows={p.calibrationPayout.textbook}
              color={C.tb}
            />
            <CalChart
              title="Plain history"
              rows={p.calibrationPayout.fhs}
              color={C.fhs}
            />
            <CalChart
              title="Parachute"
              rows={p.calibrationPayout.parachute}
              color={C.para}
            />
          </div>
        </More>

        <More label="Head to head: buyers always pick the cheaper price">
          <p className="mb-4 max-w-3xl text-sm text-zinc-400">
            Two vaults compete and every buyer takes the lower price, the worst
            case for a seller. Against plain history, Parachute earns more than
            twice as much. Against the textbook, both vaults end in profit; the
            textbook vault earns more, because the buyers it keeps are the ones
            it overcharges.
          </p>
          <div className="grid md:grid-cols-2 gap-4">
            <DuelCard
              title="Parachute vs. plain history"
              a={p.duels.fhsVsParachute.fhs}
              aName="Plain history"
              b={p.duels.fhsVsParachute.para}
            />
            <DuelCard
              title="Parachute vs. textbook"
              a={p.duels.textbookVsParachute.tb}
              aName="Textbook"
              b={p.duels.textbookVsParachute.para}
            />
          </div>
        </More>

        <More label="What this test can't show">
          <div className="space-y-2 text-sm text-zinc-300">
            <p>
              <b>Delisted tokens.</b> {p.survivorship}
            </p>
            <p>
              <b>Large caps.</b> Only {tiers.large ?? 0} tokens are large enough
              for that group, so Parachute charges about twice what they paid
              out. That&apos;s the safe side of wrong.
            </p>
            <p>
              <b>Refusals.</b> Parachute declined {all.parachuteDeclined} of{" "}
              {p.observations.toLocaleString()} quotes, mostly micro caps where
              a full payout was more likely than 10%, or any payout more likely
              than 45%.
            </p>
            <p className="text-xs text-zinc-500">
              Method: {p.method}. Tokens: {tiers.micro ?? 0} micro,{" "}
              {tiers.small ?? 0} small, {tiers.mid ?? 0} mid, {tiers.large ?? 0}{" "}
              large. Built {new Date(p.builtAt).toUTCString()}. Rerun with{" "}
              <code>npm run backtest</code>.
            </p>
          </div>
        </More>
      </div>

      <p className="text-sm text-zinc-400">
        Prices are one half. The other is whether anyone can take money they
        shouldn&apos;t.{" "}
        <Link href="/red-team" className="text-zinc-200 underline decoration-zinc-600 underline-offset-4 hover:decoration-zinc-300">
          See the nine attacks we tried
        </Link>
      </p>

      <Attribution what={`Backtest prices (${p.source})`} />
    </div>
  );
}
