"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer, ReferenceArea } from "recharts";
import Attribution from "@/components/Attribution";
import More from "@/components/More";
import { buyIxs, sendWith, fmtPrice, fmtUsd, pct, explorer, SignedQuote } from "@/lib/client";
import { policyPda } from "@/lib/onchain";

type Q = {
  ok: boolean; reason?: string; rate: number; expPayout: number; pAny: number; pFull: number; z: number;
  token: { expPayout: number; pAny: number; windows: number; volNow: number };
  peer?: { expPayout: number; pAny: number; tokens: number };
  textbook: { expPayout: number; pAny: number };
  maxCoverUsd: number | null; tenor: 1 | 7; layer: number; floorDrop: number; limitDrop: number;
};
type Data = {
  coin: { id: string; symbol: string; name: string; image: string; mint: string | null; price: number; marketCap: number; volume24h: number; change24h: number | null };
  tier: string; days: number; history: [number, number][]; quotes: Q[]; plan: string; at: string; error?: string;
};

const CHIPS: [string, string][] = [["bonk", "BONK"], ["dogwifcoin", "WIF"], ["popcat", "POPCAT"], ["fartcoin", "FARTCOIN"], ["solana", "SOL"]];

export default function Home() {
  const [query, setQuery] = useState("bonk");
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tenor, setTenor] = useState<1 | 7>(7);
  const [layer, setLayer] = useState(1);
  const [cover, setCover] = useState(1000);
  const [usdcMint, setUsdcMint] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ sig: string; policy: string } | null>(null);
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setErr(null);
    setDone(null);
    try {
      const r = (await fetch(`/api/token?q=${encodeURIComponent(q)}`).then((r) => r.json())) as Data;
      if (r.error) throw new Error(r.error);
      setData(r);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load("bonk");
    fetch("/api/vault")
      .then((r) => r.json())
      .then((v) => v.usdcMint && setUsdcMint(v.usdcMint))
      .catch(() => undefined);
  }, [load]);

  const rows = useMemo(() => data?.quotes.filter((q) => q.tenor === tenor) ?? [], [data, tenor]);
  const sel = rows.find((q) => q.layer === layer);
  const chart = useMemo(() => data?.history.map(([t, p]) => ({ t, p })) ?? [], [data]);
  const floorPx = data && sel ? data.coin.price * (1 - sel.floorDrop) : 0;
  const limitPx = data && sel ? data.coin.price * (1 - sel.limitDrop) : 0;

  async function buy() {
    if (!publicKey || !data || !sel || !usdcMint) return;
    setBusy("Getting a signed quote from fresh CoinGecko prices…");
    setErr(null);
    try {
      const sq = (await fetch("/api/quote", {
        method: "POST",
        body: JSON.stringify({ coin: data.coin.id, tenor, layer, coverUsd: cover, buyer: publicKey.toBase58() }),
      }).then((r) => r.json())) as SignedQuote & { error?: string };
      if (sq.error) throw new Error(sq.error);
      setBusy("Approve the purchase in your wallet…");
      const sig = await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), buyIxs(sq, new PublicKey(usdcMint)));
      setDone({ sig, policy: policyPda(BigInt(sq.quote.policyId)).toBase58() });
    } catch (e) {
      const m = (e as Error).message;
      setErr(/insufficient|0x1\b/.test(m) ? "Not enough test USDC. Use “Get test USDC” at the top." : m);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-10">
      <section className="max-w-2xl space-y-3">
        <h1 className="text-4xl md:text-5xl font-semibold tracking-tight text-white leading-tight">Protect a Solana token from a crash.</h1>
        <p className="text-lg text-slate-400">Pick a token and a floor. If the price ends below it, you get paid in USDC.</p>
      </section>

      <section className="space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load(query);
          }}
          className="flex max-w-xl gap-2"
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a token by name or mint address"
            className="flex-1 rounded-xl border border-white/15 bg-[#111833] px-4 py-3 text-base outline-none focus:border-orange-400"
          />
          <button className="rounded-xl bg-white/10 px-5 text-sm hover:bg-white/15">Search</button>
        </form>
        <div className="flex flex-wrap gap-2">
          {CHIPS.map(([id, label]) => (
            <button
              key={id}
              onClick={() => {
                setQuery(id);
                load(id);
              }}
              className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-400 hover:text-white"
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {err && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{err}</div>}
      {loading && <div className="text-sm text-slate-400">Reading a year of prices from CoinGecko…</div>}

      {data && (
        <>
          <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
            <div className="card space-y-4">
              <div className="flex items-center gap-3">
                {data.coin.image && <img src={data.coin.image} alt="" className="h-10 w-10 rounded-full" />}
                <div className="text-xl font-semibold text-white">{data.coin.name}</div>
                <div className="ml-auto text-2xl num text-white">{fmtPrice(data.coin.price)}</div>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chart} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                    <XAxis
                      dataKey="t"
                      tickFormatter={(t) => new Date(t).toLocaleDateString("en", { month: "short" })}
                      stroke="#475569"
                      fontSize={11}
                      minTickGap={60}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis hide domain={["auto", "auto"]} />
                    <Tooltip
                      contentStyle={{ background: "#111833", border: "1px solid rgba(255,255,255,.1)", fontSize: 12 }}
                      labelFormatter={(t) => new Date(Number(t)).toLocaleDateString()}
                      formatter={(v) => [fmtPrice(Number(v)), "price"]}
                    />
                    {sel && <ReferenceArea y1={limitPx} y2={floorPx} fill="#f97316" fillOpacity={0.08} />}
                    {sel && (
                      <ReferenceLine
                        y={floorPx}
                        stroke="#f97316"
                        strokeDasharray="4 4"
                        label={{ value: `your floor ${fmtPrice(floorPx)}`, fill: "#fdba74", fontSize: 12, position: "insideTopLeft" }}
                      />
                    )}
                    <Line dataKey="p" dot={false} stroke="#e2e8f0" strokeWidth={1.5} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <Attribution what="Prices" />
            </div>

            {sel && (
              <div className="card space-y-5">
                <div className="flex rounded-lg bg-white/5 p-1 text-sm">
                  {([1, 7] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setTenor(t)}
                      className={`flex-1 rounded-md py-1.5 ${tenor === t ? "bg-orange-500 text-white" : "text-slate-400"}`}
                    >
                      {t === 1 ? "1 day" : "7 days"}
                    </button>
                  ))}
                </div>
                <div>
                  <div className="mb-2 text-xs text-slate-400">Pays if the price falls more than</div>
                  <div className="grid grid-cols-3 gap-2">
                    {rows.map((q) => (
                      <button
                        key={q.layer}
                        onClick={() => setLayer(q.layer)}
                        className={`rounded-xl border py-3 text-lg num ${
                          q.layer === layer ? "border-orange-400 bg-orange-500/10 text-white" : "border-white/10 text-slate-300 hover:border-white/30"
                        }`}
                      >
                        {Math.round(q.floorDrop * 100)}%
                      </button>
                    ))}
                  </div>
                </div>
                {!sel.ok ? (
                  <div className="rounded-lg bg-red-500/10 px-3 py-3 text-sm text-red-200">{sel.reason}</div>
                ) : (
                  <>
                    <label className="block text-xs text-slate-400">
                      How much {data.coin.symbol.toUpperCase()} to protect (USD)
                      <input
                        type="number"
                        min={1}
                        value={cover}
                        onChange={(e) => setCover(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-white/15 bg-[#0b1020] px-3 py-2.5 text-lg text-white num outline-none focus:border-orange-400"
                      />
                    </label>
                    <div>
                      <div className="text-xs text-slate-400">You pay</div>
                      <div className="text-4xl font-semibold text-white num">{fmtUsd(cover * sel.rate)}</div>
                      <p className="mt-1 text-sm text-slate-400">
                        Get up to {fmtUsd(cover * (sel.limitDrop - sel.floorDrop))} if it ends below {fmtPrice(floorPx)}.
                      </p>
                    </div>
                    {sel.maxCoverUsd !== null && cover > sel.maxCoverUsd && (
                      <div className="text-xs text-amber-300">The most you can protect on this token is {fmtUsd(sel.maxCoverUsd, 0)}.</div>
                    )}
                    <button
                      onClick={buy}
                      disabled={!publicKey || !!busy || !usdcMint}
                      className="w-full rounded-xl bg-orange-500 py-3 font-medium text-white hover:bg-orange-400 disabled:opacity-40"
                    >
                      {publicKey ? "Buy protection" : "Connect a wallet to buy"}
                    </button>
                    {busy && <div className="text-xs text-slate-400">{busy}</div>}
                    {done && (
                      <div className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
                        You&apos;re covered.{" "}
                        <a className="underline" href={explorer("address", done.policy)} target="_blank" rel="noreferrer">
                          See your policy on Solana
                        </a>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {sel && (
            <More label="How this price was made">
              <div className="grid gap-8 md:grid-cols-2 text-sm">
                <div className="space-y-3">
                  <h3 className="font-medium text-white">All three floors, {tenor === 1 ? "1 day" : "7 days"}</h3>
                  <table className="w-full num">
                    <thead className="text-xs text-slate-500">
                      <tr>
                        <th className="text-left font-normal pb-2">Floor</th>
                        <th className="text-right font-normal pb-2">Per $1,000</th>
                        <th className="text-right font-normal pb-2">Textbook</th>
                        <th className="text-right font-normal pb-2">Chance it pays</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((q) => (
                        <tr key={q.layer} className="border-t border-white/5">
                          <td className="py-2">
                            −{Math.round(q.floorDrop * 100)}% to −{Math.round(q.limitDrop * 100)}%
                          </td>
                          <td className="text-right">{q.ok ? fmtUsd(q.rate * 1000) : "refused"}</td>
                          <td className="text-right text-slate-500">{fmtUsd(Math.max(q.textbook.expPayout * 1.3, 0.002) * 1000)}</td>
                          <td className="text-right">{pct(q.pAny)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-xs text-slate-500">
                    Each floor pays the fall below it, down to the second number. Textbook: the bell-curve model most option
                    calculators use, with the same margin.
                  </p>
                </div>
                <div className="space-y-3">
                  <h3 className="font-medium text-white">The selected floor</h3>
                  <div className="grid grid-cols-2 gap-y-1.5 num">
                    <span className="text-slate-400">{data.coin.symbol.toUpperCase()}&apos;s own history</span>
                    <span className="text-right">{pct(sel.token.expPayout, 2)} expected payout</span>
                    <span className="text-slate-400">Similar-size tokens{sel.peer ? ` (${sel.peer.tokens})` : ""}</span>
                    <span className="text-right">{sel.peer ? `${pct(sel.peer.expPayout, 2)} expected payout` : "none yet"}</span>
                    <span className="text-slate-400">Weight on its own history</span>
                    <span className="text-right">{pct(sel.z, 0)}</span>
                    <span className="text-slate-400">Blended, plus 30% margin</span>
                    <span className="text-right">{pct(sel.rate, 2)} of cover</span>
                    <span className="text-slate-400">Chance of a full payout</span>
                    <span className="text-right">{pct(sel.pFull, 1)}</span>
                  </div>
                  <p className="text-xs text-slate-500">
                    {data.coin.name}: {data.tier} cap, {data.days} days of CoinGecko history. It settles on the average price over
                    the last {tenor === 1 ? "6" : "24"} hours, so one trade at the last minute can&apos;t decide it.
                  </p>
                </div>
              </div>
            </More>
          )}
        </>
      )}
    </div>
  );
}
