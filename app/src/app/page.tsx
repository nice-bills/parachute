"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer, ReferenceArea } from "recharts";
import Attribution from "@/components/Attribution";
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

const CHIPS = ["bonk", "dogwifcoin", "popcat", "jupiter-exchange-solana", "solana", "fartcoin"];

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
    <div className="space-y-8">
      <section className="max-w-3xl">
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-white">A price floor for any Solana token.</h1>
        <p className="mt-3 text-slate-400 leading-relaxed">
          Pick a token and a floor. If its price ends the period below the floor, the vault pays you the fall in USDC.
          Every price comes from a year of CoinGecko history, and the vault refuses cover it can&apos;t afford.
        </p>
      </section>

      <section className="flex flex-wrap items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load(query);
          }}
          className="flex gap-2"
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Token name, symbol or mint address"
            className="w-72 rounded-lg border border-white/15 bg-[#111833] px-3 py-2 text-sm outline-none focus:border-orange-400"
          />
          <button className="rounded-lg bg-white/10 px-4 py-2 text-sm hover:bg-white/15">Price it</button>
        </form>
        {CHIPS.map((c) => (
          <button
            key={c}
            onClick={() => {
              setQuery(c);
              load(c);
            }}
            className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-400 hover:text-white"
          >
            {c.split("-")[0]}
          </button>
        ))}
      </section>

      {err && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{err}</div>}
      {loading && <div className="text-sm text-slate-400">Reading a year of prices from CoinGecko…</div>}

      {data && (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-6">
            <div className="card">
              <div className="flex items-center gap-3">
                {data.coin.image && <img src={data.coin.image} alt="" className="h-9 w-9 rounded-full" />}
                <div>
                  <div className="text-lg font-semibold text-white">
                    {data.coin.name} <span className="text-slate-400 text-sm">{data.coin.symbol}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {data.tier} cap · {data.days} days of history · 24h volume {fmtUsd(data.coin.volume24h, 0)}
                  </div>
                </div>
                <div className="ml-auto text-right">
                  <div className="text-xl num text-white">{fmtPrice(data.coin.price)}</div>
                  {data.coin.change24h !== null && (
                    <div className={`text-xs num ${data.coin.change24h < 0 ? "text-red-300" : "text-emerald-300"}`}>
                      {data.coin.change24h.toFixed(1)}% 24h
                    </div>
                  )}
                </div>
              </div>
              <div className="mt-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chart} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                    <XAxis
                      dataKey="t"
                      tickFormatter={(t) => new Date(t).toLocaleDateString("en", { month: "short" })}
                      stroke="#475569"
                      fontSize={11}
                      minTickGap={40}
                    />
                    <YAxis tickFormatter={(v) => fmtPrice(v)} stroke="#475569" fontSize={11} width={74} domain={["auto", "auto"]} />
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
                        label={{ value: "floor", fill: "#fdba74", fontSize: 11, position: "insideTopLeft" }}
                      />
                    )}
                    {sel && (
                      <ReferenceLine
                        y={limitPx}
                        stroke="#64748b"
                        strokeDasharray="2 4"
                        label={{ value: "limit", fill: "#94a3b8", fontSize: 11, position: "insideBottomLeft" }}
                      />
                    )}
                    <Line dataKey="p" dot={false} stroke="#e2e8f0" strokeWidth={1.5} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <Attribution what="Price history and spot price" />
            </div>

            <div className="card">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-white">Choose a floor</h2>
                <div className="flex rounded-lg bg-white/5 p-0.5 text-sm">
                  {([1, 7] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setTenor(t)}
                      className={`rounded-md px-3 py-1 ${tenor === t ? "bg-orange-500 text-white" : "text-slate-400"}`}
                    >
                      {t === 1 ? "1 day" : "7 days"}
                    </button>
                  ))}
                </div>
              </div>
              <table className="mt-4 w-full text-sm num">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="text-left font-normal pb-2">Cover</th>
                    <th className="text-right font-normal pb-2">Price per $1,000</th>
                    <th className="text-right font-normal pb-2">Chance it pays</th>
                    <th className="text-right font-normal pb-2 hidden md:table-cell">Textbook price</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((q) => (
                    <tr
                      key={q.layer}
                      onClick={() => setLayer(q.layer)}
                      className={`cursor-pointer border-t border-white/5 ${q.layer === layer ? "bg-orange-500/10" : "hover:bg-white/5"}`}
                    >
                      <td className="py-2.5 pl-2">
                        Falls past −{Math.round(q.floorDrop * 100)}%
                        <div className="text-[11px] text-slate-500">pays the fall down to −{Math.round(q.limitDrop * 100)}%</div>
                      </td>
                      <td className="text-right">{q.ok ? fmtUsd(q.rate * 1000) : <span className="text-red-300">No cover</span>}</td>
                      <td className="text-right">{pct(q.pAny)}</td>
                      <td className="text-right hidden md:table-cell text-slate-500">
                        {fmtUsd(Math.max(q.textbook.expPayout * 1.3, 0.002) * 1000)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-[11px] text-slate-500">
                Textbook price: the same cover from a plain lognormal model on 30 days of volatility, with the same margin. The
                Proof page shows how each did against what happened.
              </p>
            </div>
          </div>

          <div className="space-y-6">
            {sel && (
              <div className="card space-y-4">
                <h2 className="font-semibold text-white">
                  {data.coin.symbol} {tenor === 1 ? "1-day" : "7-day"} floor at {fmtPrice(floorPx)}
                </h2>
                {!sel.ok ? (
                  <div className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-200">{sel.reason}</div>
                ) : (
                  <>
                    <label className="block text-xs text-slate-400">
                      Cover (USD value of the {data.coin.symbol} you hold)
                      <input
                        type="number"
                        min={1}
                        value={cover}
                        onChange={(e) => setCover(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-white/15 bg-[#0b1020] px-3 py-2 text-base text-white num outline-none focus:border-orange-400"
                      />
                    </label>
                    <dl className="grid grid-cols-2 gap-y-2 text-sm num">
                      <dt className="text-slate-400">You pay now</dt>
                      <dd className="text-right text-white font-medium">{fmtUsd(cover * sel.rate)}</dd>
                      <dt className="text-slate-400">Most it can pay you</dt>
                      <dd className="text-right">{fmtUsd(cover * (sel.limitDrop - sel.floorDrop))}</dd>
                      <dt className="text-slate-400">Pays when price is below</dt>
                      <dd className="text-right">{fmtPrice(floorPx)}</dd>
                      <dt className="text-slate-400">Full payout at</dt>
                      <dd className="text-right">{fmtPrice(limitPx)}</dd>
                    </dl>
                    {sel.maxCoverUsd !== null && cover > sel.maxCoverUsd && (
                      <div className="text-xs text-amber-300">
                        Cover for {data.coin.symbol} is capped at {fmtUsd(sel.maxCoverUsd, 0)}, set by its trading volume.
                      </div>
                    )}
                    <button
                      onClick={buy}
                      disabled={!publicKey || !!busy || !usdcMint}
                      className="w-full rounded-lg bg-orange-500 py-2.5 font-medium text-white hover:bg-orange-400 disabled:opacity-40"
                    >
                      {publicKey ? `Buy cover for ${fmtUsd(cover * sel.rate)}` : "Connect a wallet to buy"}
                    </button>
                    {busy && <div className="text-xs text-slate-400">{busy}</div>}
                    {done && (
                      <div className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
                        Covered. Your policy is onchain:{" "}
                        <a className="underline" href={explorer("address", done.policy)} target="_blank" rel="noreferrer">
                          policy
                        </a>{" "}
                        ·{" "}
                        <a className="underline" href={explorer("tx", done.sig)} target="_blank" rel="noreferrer">
                          transaction
                        </a>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500">
                      Settles at the average CoinGecko price over the last {tenor === 1 ? "6" : "24"} hours before expiry, so one
                      trade at the last minute can&apos;t decide it.
                    </p>
                  </>
                )}
              </div>
            )}

            {sel && (
              <div className="card text-sm space-y-3">
                <h3 className="font-semibold text-white">How this price was made</h3>
                <div className="grid grid-cols-2 gap-y-1.5 num">
                  <span className="text-slate-400">{data.coin.symbol}&apos;s own history</span>
                  <span className="text-right">{pct(sel.token.expPayout, 2)} expected payout</span>
                  <span className="text-slate-400">Similar tokens ({sel.peer ? `${sel.peer.tokens}` : "none yet"})</span>
                  <span className="text-right">{sel.peer ? `${pct(sel.peer.expPayout, 2)} expected payout` : "–"}</span>
                  <span className="text-slate-400">Weight on its own history</span>
                  <span className="text-right">{pct(sel.z, 0)}</span>
                  <span className="text-slate-400">Blended expected payout</span>
                  <span className="text-right">{pct(sel.expPayout, 2)}</span>
                  <span className="text-slate-400">Margin for the vault</span>
                  <span className="text-right">30%</span>
                  <span className="text-slate-400">Chance of a full payout</span>
                  <span className="text-right">{pct(sel.pFull, 1)}</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  A token with a short history borrows evidence from tokens of a similar size. The vault refuses cover when the
                  chance of a full payout is above 10%.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
