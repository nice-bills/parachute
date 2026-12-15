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
import { PageHead } from "@/components/ui";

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

const C = { tb: "#8b90a0", fhs: "#625e56", para: "#1f7a4d", actual: "#151412" };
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
      <h3 className="text-sm font-medium text-ink mb-1">{title}</h3>
      <p className="text-[11px] text-ink-2 mb-3">
        Expected payout per $1 of cover, by riskiness decile
      </p>
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ left: -12, right: 4, top: 4, bottom: 0 }}
          >
            <CartesianGrid stroke="#ddd6c8" vertical={false} />
            <XAxis dataKey="decile" tick={{ fill: "#625e56", fontSize: 11 }} />
            <YAxis tick={{ fill: "#625e56", fontSize: 11 }} unit="%" />
            <Tooltip
              contentStyle={{
                background: "#f8f5ee",
                border: "1px solid #dfe2ea",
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
    <tr className="border-t border-line">
      <td className="py-1.5" style={{ color }}>
        {name}
      </td>
      <td className="num text-right">{x.policies.toLocaleString()}</td>
      <td className="num text-right">${x.premiums.toFixed(2)}</td>
      <td className="num text-right">${x.claims.toFixed(2)}</td>
      <td className="num text-right">{pc(x.lossRatio, 0)}</td>
      <td
        className={`num text-right ${x.pnl >= 0 ? "text-good" : "text-bad"}`}
      >
        ${x.pnl.toFixed(2)}
      </td>
    </tr>
  );
  return (
    <div className="card min-w-0">
      <h3 className="text-sm font-medium text-ink mb-2">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[26rem] text-xs text-ink-2">
          <thead className="text-ink-3">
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
    return <div className="text-ink-2 text-sm">Loading the backtest…</div>;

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
      <PageHead
        title="Are the prices right?"
        lede={
          <>
          We priced {p.observations.toLocaleString()} past floors on{" "}
          {p.tokens.length} tokens, using only what was known each day, then
          checked what really happened.
          </>
        }
      />

      <section className="card grid gap-6 md:grid-cols-[1fr_1.6fr] md:items-center">
        <div className="space-y-4">
          <div>
            <div className="text-[13px] text-ink-2">
              How close the price was to what paid out (1.00 is perfect)
            </div>
            <div className="mt-2 flex items-baseline gap-6">
              <div>
                <div className="font-display text-[48px] font-extrabold leading-none tracking-[-0.04em] text-accent num md:text-[56px]">
                  {p.fairPriceRatio.all.para.toFixed(2)}
                </div>
                <div className="text-sm text-ink-2">Parachute</div>
              </div>
              <div>
                <div className="font-display text-[30px] font-extrabold leading-none tracking-[-0.03em] text-ink-3 num">
                  {p.fairPriceRatio.all.tb.toFixed(2)}
                </div>
                <div className="text-sm text-ink-3">Textbook model</div>
              </div>
            </div>
          </div>
          <p className="text-sm text-ink-2">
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
              <CartesianGrid stroke="#ddd6c8" vertical={false} />
              <XAxis
                dataKey="group"
                tick={{ fill: "#625e56", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                domain={[0, 1.2]}
                ticks={[0, 0.5, 1]}
                tick={{ fill: "#625e56", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                contentStyle={{
                  background: "#f8f5ee",
                  border: "1px solid #dfe2ea",
                  fontSize: 12,
                }}
                formatter={(v) => Number(v).toFixed(2)}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <ReferenceLine y={1} stroke="#151412" strokeDasharray="4 4" />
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
          <ul className="text-sm text-ink-2 space-y-2">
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
          <p className="mt-4 text-sm text-ink-2">
            Over the year the vault made ${all.parachute.pnl.toFixed(0)} on{" "}
            {all.parachute.policies.toLocaleString()} policies of $1 each, after
            its 30% margin.
          </p>
        </More>

        <More label="Does the price follow the risk?">
          <p className="mb-4 max-w-3xl text-sm text-ink-2">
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
          <p className="mb-4 max-w-3xl text-sm text-ink-2">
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
          <div className="space-y-2 text-sm text-ink-2">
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
            <p className="text-xs text-ink-3">
              Method: {p.method}. Tokens: {tiers.micro ?? 0} micro,{" "}
              {tiers.small ?? 0} small, {tiers.mid ?? 0} mid, {tiers.large ?? 0}{" "}
              large. Built {new Date(p.builtAt).toUTCString()}. Rerun with{" "}
              <code>npm run backtest</code>.
            </p>
          </div>
        </More>
      </div>

      <p className="text-sm text-ink-2">
        Prices are one half. The other is whether anyone can take money they
        shouldn&apos;t.{" "}
        <Link href="/red-team" className="text-ink underline decoration-ink-3 underline-offset-4 hover:decoration-ink">
          See the attacks we tried
        </Link>
      </p>

      <Attribution what={`Backtest prices (${p.source})`} />
    </div>
  );
}
