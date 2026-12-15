"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageHead } from "@/components/ui";
import { VixSummary } from "@/lib/vix";

type OnchainEntry = {
  symbol: string;
  mint: string;
  pda: string;
  spot: number;
  rate7d10Bps: number;
  pAny7d10Bps: number;
  updatedAt: number;
};

type VixResponse = VixSummary & {
  program: string;
  onchain: OnchainEntry[];
  attribution: string;
  error?: string;
};

type SnippetTab = "api" | "rust" | "badge";

const REGIME_STYLE: Record<VixSummary["regime"], string> = {
  Calm: "bg-good/15 text-good",
  Normal: "bg-sunk text-ink",
  Elevated: "bg-warn/15 text-warn",
  Extreme: "bg-bad/15 text-bad",
};

export default function VixPage() {
  const [data, setData] = useState<VixResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<SnippetTab>("api");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch("/api/vix")
      .then((r) => r.json())
      .then((d: VixResponse) => {
        if (d.error) setErr(d.error);
        else setData(d);
      })
      .catch((e) => setErr((e as Error).message));
  }, []);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://getparachute.onrender.com";
  const program = data?.program ?? "4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP";
  const firstOnchain = data?.onchain?.[0];

  const snippets: Record<SnippetTab, string> = {
    api: `curl -s ${origin}/api/vix | jq '{headline, regime, groups: .groups | map({group, vix, cost: .medianCost7d10})}'`,
    rust: `// Read Parachute's live ProtectionIndex PDA on Solana devnet\n// Program: ${program}\nlet (index_pda, _) = Pubkey::find_program_address(\n    &[b"index", token_mint.as_ref()],\n    &PARACHUTE_PROGRAM_ID,\n);\n// rates[3] = 7d -10% floor cost (bps), p_any[3] = crash probability (bps)`,
    badge: `![Solana LT-VIX](${origin}/api/vix/badge)\n![WIF Floor](${origin}/api/vix/badge?token=wif)`,
  };

  function copySnippet() {
    navigator.clipboard?.writeText(snippets[tab]).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  }

  return (
    <div className="space-y-8">
      <PageHead
        eyebrow="Long-Tail VIX · CoinGecko × Solana"
        title="The VIX for Solana's long tail."
        lede="What it actually costs to insure against a 10% weekly crash across Solana memecoins, majors, tokenized stocks, and gold — priced from CoinGecko history and published on-chain for any protocol or bot."
      />

      {err && <div className="rounded-2xl bg-bad/10 px-4 py-3 text-sm text-bad">{err}</div>}

      {!data && !err && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="card h-56 animate-pulse" />
          <div className="card h-56 animate-pulse" />
        </div>
      )}

      {data && (
        <>
          {/* Hero Index Card + 4 Asset Class Comparison */}
          <section className="grid gap-4 lg:grid-cols-12">
            <div className="card flex flex-col justify-between gap-6 lg:col-span-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-ink-3">Solana LT-VIX</span>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${REGIME_STYLE[data.regime]}`}>
                    {data.regime}
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-3">
                  <span className="big text-[76px] leading-none text-ink md:text-[92px]">
                    {data.headline.toFixed(1)}
                  </span>
                  {data.delta7d !== null && (
                    <span className={`text-base font-bold num ${data.delta7d > 0 ? "text-bad" : "text-good"}`}>
                      {data.delta7d > 0 ? "+" : ""}
                      {data.delta7d.toFixed(1)} vs 7d ago
                    </span>
                  )}
                </div>
                <p className="mt-4 text-sm leading-relaxed text-ink-2">{data.summary}</p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-xs text-ink-3">
                <span>Annualized tail-risk scale (S&amp;P VIX ≈ 15–20)</span>
                <span>Updated {new Date(data.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:col-span-7">
              {data.groups.map((g) => (
                <div key={g.group} className="card flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-ink">{g.label}</span>
                    <span className="rounded-full bg-sunk px-2.5 py-0.5 text-xs font-semibold text-ink-2 num">
                      {g.count} {g.count === 1 ? "asset" : "assets"}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <div className="big text-[44px] leading-none text-ink">{g.vix.toFixed(1)}</div>
                      <div className="mt-1 text-xs text-ink-3">LT-VIX score</div>
                    </div>
                    <div className="text-right">
                      <div className="font-display text-2xl font-extrabold text-accent num">
                        ${g.medianCost7d10.toFixed(2)}
                      </div>
                      <div className="text-xs text-ink-3">per $1K / 7d −10%</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-line pt-2.5 text-xs text-ink-2 num">
                    <span>Weekly −10% odds: {Math.round(g.medianPAny7d10 * 100)}%</span>
                    {g.worstWeek !== null && (
                      <span className={g.worstWeek < 0 ? "font-semibold text-bad" : "font-semibold text-good"}>
                        Worst 7d: {(g.worstWeek * 100).toFixed(1)}%
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 30-Day Real CoinGecko Rolling LT-VIX Chart */}
          {data.series.length > 2 && (
            <section className="card space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-lg font-extrabold tracking-[-0.02em] text-ink">
                    Realized tail volatility across Solana asset classes
                  </h2>
                  <p className="text-sm text-ink-2">
                    Rolling 7-day annualized volatility from CoinGecko daily closes: Memecoins vs Majors vs Tokenized Stocks.
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs font-semibold text-ink-2">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#b9472c]" /> Memes</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#1f7a4d]" /> Majors</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#625e56]" /> Stocks</span>
                </div>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.series} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="4 4" stroke="rgba(21,20,18,0.08)" />
                    <XAxis
                      dataKey="day"
                      tickFormatter={(v) => (v === 0 ? "Today" : `${v}d`)}
                      tick={{ fontSize: 12, fill: "#625e56" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis tick={{ fontSize: 12, fill: "#625e56" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      labelFormatter={(v) => (v === 0 ? "Today" : `${Math.abs(Number(v))} days ago`)}
                      contentStyle={{
                        background: "#141311",
                        border: "1px solid rgba(244,240,231,0.14)",
                        borderRadius: 14,
                        color: "#f4f0e7",
                        fontSize: 13,
                      }}
                    />
                    <Line type="monotone" dataKey="meme" name="Memes" stroke="#b9472c" strokeWidth={3} dot={false} connectNulls />
                    <Line type="monotone" dataKey="major" name="Majors" stroke="#1f7a4d" strokeWidth={2.5} dot={false} connectNulls />
                    <Line type="monotone" dataKey="stock" name="Stocks" stroke="#625e56" strokeWidth={2} strokeDasharray="5 5" dot={false} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {/* Ranked Fear Board */}
          <section className="card space-y-4">
            <div>
              <h2 className="text-lg font-extrabold tracking-[-0.02em] text-ink">Fear board: cost to insure $1,000 for 7 days</h2>
              <p className="text-sm text-ink-2">Sorted from most expensive to protect to calmest, priced from 365 days of CoinGecko history.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs uppercase tracking-wider text-ink-3">
                    <th className="pb-2.5 font-semibold">Asset</th>
                    <th className="pb-2.5 text-right font-semibold">LT-VIX</th>
                    <th className="pb-2.5 text-right font-semibold">7d −10% floor</th>
                    <th className="pb-2.5 text-right font-semibold">Weekly −10% odds</th>
                    <th className="pb-2.5 text-right font-semibold">Paid last year</th>
                    <th className="pb-2.5 text-right font-semibold" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.tokens.map((t) => (
                    <tr key={t.id} className="hover:bg-sunk/40">
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2.5">
                          {t.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={t.image} alt="" className="h-7 w-7 rounded-full bg-sunk object-cover" />
                          ) : (
                            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sunk text-xs font-bold text-ink">
                              {t.symbol.slice(0, 2)}
                            </span>
                          )}
                          <div>
                            <div className="font-bold text-ink">{t.symbol}</div>
                            <div className="text-xs text-ink-3">{t.name}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 text-right font-bold num text-ink">{t.vix.toFixed(1)}</td>
                      <td className="py-3 text-right font-bold num text-accent">${t.cost7d10.toFixed(2)}</td>
                      <td className="py-3 text-right num text-ink-2">{Math.round(t.pAny7d10 * 100)}%</td>
                      <td className="py-3 text-right num text-ink-2">
                        {t.paidWeeks}/{t.totalWeeks} wks
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <Link
                          href={`/?token=${encodeURIComponent(t.id)}`}
                          className="inline-flex rounded-full bg-sunk px-3.5 py-1.5 text-xs font-bold text-ink hover:brightness-95"
                        >
                          Cover →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* On-Chain Composability + Public API + Embeddable Badge */}
          <section className="card space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold tracking-[-0.02em] text-ink">
                  Plug Long-Tail VIX into any Solana protocol, bot, or site
                </h2>
                <p className="text-sm text-ink-2">
                  Lending protocols can tighten LTVs when LT-VIX spikes; trading bots can size positions or auto-hedge via{" "}
                  <code className="font-mono text-xs">/api/vix</code> or read our on-chain{" "}
                  <code className="font-mono text-xs">ProtectionIndex</code> PDAs directly.
                </p>
              </div>
              <div className="flex gap-1 rounded-full bg-sunk p-1 text-xs font-bold">
                {(["api", "rust", "badge"] as const).map((k) => (
                  <button
                    key={k}
                    onClick={() => setTab(k)}
                    className={`rounded-full px-3.5 py-1.5 transition-colors ${tab === k ? "seg-on" : "text-ink-2"}`}
                  >
                    {k === "api" ? "REST API" : k === "rust" ? "Solana PDA" : "SVG Badge"}
                  </button>
                ))}
              </div>
            </div>

            <div className="dark-panel relative rounded-2xl p-4">
              <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-ink">
                <code>{snippets[tab]}</code>
              </pre>
              <button
                onClick={copySnippet}
                className="absolute right-3 top-3 rounded-full bg-sunk px-3 py-1 text-xs font-semibold text-ink hover:brightness-110"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>

            {tab === "badge" && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <span className="text-xs font-semibold text-ink-3">Live preview:</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/api/vix/badge" alt="Solana LT-VIX live badge" className="h-7" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/api/vix/badge?token=wif" alt="WIF floor live badge" className="h-7" />
              </div>
            )}

            {data.onchain.length > 0 && (
              <div className="border-t border-line pt-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-ink-3">
                    Live on-chain ProtectionIndex PDAs ({data.onchain.length} tokens on Solana devnet)
                  </span>
                  {firstOnchain && (
                    <span className="text-xs text-ink-3">
                      Program{" "}
                      <a
                        className="font-mono underline hover:text-ink"
                        href={`https://explorer.solana.com/address/${data.program}?cluster=devnet`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {data.program.slice(0, 6)}…{data.program.slice(-6)}
                      </a>
                    </span>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                  {data.onchain.map((o) => (
                    <a
                      key={o.pda}
                      href={`https://explorer.solana.com/address/${o.pda}?cluster=devnet`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-2xl bg-sunk/70 px-3.5 py-2.5 transition-colors hover:bg-sunk"
                    >
                      <div className="flex items-baseline justify-between">
                        <span className="text-sm font-extrabold text-ink">{o.symbol}</span>
                        <span className="font-mono text-xs font-bold text-accent">
                          {(o.rate7d10Bps / 100).toFixed(2)}%
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-ink-3">
                        {o.pda.slice(0, 6)}…{o.pda.slice(-4)} ↗
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
