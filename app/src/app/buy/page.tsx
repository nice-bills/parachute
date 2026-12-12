"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { useConnectSheet, useTxFinished } from "@/components/WalletConnect";
import { labelNextPhoneTx, type TxDone } from "@/lib/deeplinkWallet";
import { PageHead, Segmented, SlideToConfirm, TokenDot } from "@/components/ui";
import { sendPrebuilt, walletFunds, fmtPrice, fmtUsd, explorer, blinkLink, xPostLink } from "@/lib/client";
import { TEST_TOKENS } from "@/lib/testTokens";

type Floor = { floorPct: number; tenor: number; ok: boolean; reason: string | null; rate: number; cost: number; back: number; maxCoverUsd: number | null };
type Preview = {
  swap: { token: { symbol: string; coingeckoId: string }; source: "jupiter" | "coingecko"; outTokens: number; price: number; route: string[]; priceImpactPct: number | null };
  floors: Floor[];
  coinPrice: number;
  image: string;
  history: [number, number][];
  at: string;
  error?: string;
};

const USDC = process.env.NEXT_PUBLIC_USDC_MINT ?? "izygPxKQoRD3HCoJew5pxfxheBMkdW656815NCHiFaD";
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const tokens = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 });

/** Ninety days of prices, with the floor drawn under today's price. */
function FloorLine({ history, floor }: { history: [number, number][]; floor: number }) {
  const W = 600;
  const H = 140;
  const pts = history.map((p) => p[1]);
  if (pts.length < 2) return null;
  const lo = Math.min(...pts, floor) * 0.92;
  const hi = Math.max(...pts) * 1.03;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const yf = y(floor);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[110px] w-full sm:h-[140px]" aria-hidden>
      <defs>
        <pattern id="fl" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="currentColor" strokeWidth="3" className="text-good" opacity="0.25" />
        </pattern>
      </defs>
      <rect x="0" y={yf} width={W} height={H - yf} fill="url(#fl)" />
      <line x1="0" x2={W} y1={yf} y2={yf} stroke="currentColor" className="text-good" strokeWidth="2" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />
      <path d={line} fill="none" stroke="currentColor" className="text-ink" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export default function Buy() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { open: openConnect } = useConnectSheet();

  const [sym, setSym] = useState("BONK");
  const [usdStr, setUsdStr] = useState("100");
  const [floorPct, setFloorPct] = useState(20);
  const [tenor, setTenor] = useState(7);
  const [data, setData] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ sig: string; policy: string; tokens: number } | null>(null);
  const [funds, setFunds] = useState<{ sol: number; usdc: number } | null>(null);
  const [fauceting, setFauceting] = useState(false);
  const usd = Number(usdStr) || 0;

  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const d = (await fetch(`/api/swap?token=${sym}&usd=${Math.max(usd, 1)}`).then((r) => r.json())) as Preview;
        if (!live) return;
        if (d.error) throw new Error(d.error);
        setData(d);
        setErr(null);
      } catch (e) {
        if (live) setErr((e as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [sym, usd]);

  const loadFunds = useCallback(async () => {
    if (!publicKey) return setFunds(null);
    setFunds(await walletFunds(connection, publicKey, new PublicKey(USDC)).catch(() => null));
  }, [connection, publicKey]);
  useEffect(() => {
    loadFunds();
  }, [loadFunds]);

  const f = data?.floors.find((x) => x.floorPct === floorPct && x.tenor === tenor);
  const total = usd + (f?.ok ? f.cost : 0);
  const floorPx = data ? data.coinPrice * (1 - floorPct / 100) : 0;
  const ends = data ? day(Date.parse(data.at) + tenor * 86_400_000) : "";
  const needFunds = !!publicKey && !!funds && (funds.usdc < total || funds.sol < 0.003);
  const tooSmall = usd < 5 || usd > 5000;

  const pendingPolicy = useRef<{ policy: string; tokens: number } | null>(null);
  const finished = useCallback(
    (d: TxDone) => {
      setBusy(null);
      if (d.ok) {
        setErr(null);
        if (pendingPolicy.current) setDone({ sig: d.signature ?? "", ...pendingPolicy.current });
      } else setErr(d.error ?? "It didn't go through.");
      loadFunds();
    },
    [loadFunds],
  );
  useTxFinished(finished);

  async function faucet() {
    if (!publicKey) return;
    setFauceting(true);
    setErr(null);
    try {
      const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58() }) }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      await new Promise((ok) => setTimeout(ok, 1500));
      await loadFunds();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setFauceting(false);
    }
  }

  async function buy() {
    if (!publicKey || !f?.ok) return;
    setBusy("Getting the price and a signed floor…");
    setErr(null);
    try {
      const r = await fetch("/api/swap", { method: "POST", body: JSON.stringify({ token: sym, usd, floorPct, tenor, buyer: publicKey.toBase58() }) }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      setBusy("Approve in your wallet…");
      pendingPolicy.current = { policy: r.policy, tokens: r.tokens };
      labelNextPhoneTx(`${sym} with a floor`);
      const sig = await sendPrebuilt(connection, r.transaction, (tx, c) => sendTransaction(tx, c));
      setDone({ sig, policy: r.policy, tokens: r.tokens });
      loadFunds();
    } catch (e) {
      setErr((e as Error).message);
      loadFunds();
    } finally {
      setBusy(null);
    }
  }

  const action = !publicKey ? (
    <button onClick={openConnect} className="btn-accent w-full">
      Connect a wallet to buy
    </button>
  ) : done ? (
    <div className="space-y-2 rounded-2xl bg-green/20 p-4">
      <p className="text-[17px] font-bold text-ink">
        You own {tokens(done.tokens)} {sym}, with a floor
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href="/policies" className="font-semibold text-accent underline">
          See your covers
        </Link>
        <a className="text-ink-2 underline" href={explorer("tx", done.sig)} target="_blank" rel="noreferrer">
          On Solana
        </a>
        <a
          className="text-ink-2 underline"
          href={xPostLink(`I bought ${sym} with a ${floorPct}% floor under it, in one tap, with Parachute. Put a floor under yours:`, blinkLink(location.origin, data?.swap.token.coingeckoId ?? sym, 7))}
          target="_blank"
          rel="noreferrer"
        >
          Post on X
        </a>
        <button onClick={() => setDone(null)} className="text-ink-2 underline">
          Buy more
        </button>
      </div>
    </div>
  ) : needFunds ? (
    <div className="space-y-2">
      <p className="text-sm text-ink-2">
        {funds && funds.usdc < total ? `You need ${fmtUsd(total)} of test USDC.` : "You need a little devnet SOL for the fee."} It&apos;s free on devnet.
      </p>
      <button onClick={faucet} disabled={fauceting} className="btn-accent w-full">
        {fauceting ? "Sending…" : "Get test USDC"}
      </button>
    </div>
  ) : f?.ok && !tooSmall ? (
    <SlideToConfirm label="Slide to buy with a floor" right={fmtUsd(total)} onConfirm={buy} disabled={loading} busy={busy} />
  ) : null;

  return (
    <div className="space-y-4 pb-[calc(9rem+env(safe-area-inset-bottom))] md:space-y-5 lg:pb-0">
      <PageHead
        eyebrow="Buy · devnet"
        title="Buy a token with a floor under it."
        lede="One swipe swaps USDC into the token and covers it in the same transaction. If it falls past your floor, you get paid in USDC."
      />

      <div className="flex flex-wrap gap-2 px-1">
        {TEST_TOKENS.map((t) => (
          <button
            key={t.symbol}
            onClick={() => {
              if (t.symbol === sym) return;
              setSym(t.symbol);
              setData(null);
              setDone(null);
            }}
            aria-pressed={t.symbol === sym}
            className={`min-h-11 rounded-full px-5 text-[15px] font-semibold transition-colors ${t.symbol === sym ? "seg-on" : "bg-sunk text-ink-2 hover:text-ink"}`}
          >
            {t.symbol}
          </button>
        ))}
      </div>

      {err && !data && <div className="rounded-2xl bg-bad/15 px-4 py-3 text-sm text-bad">{err}</div>}
      {!data && !err && <div className="px-1 text-sm text-ink-2">Getting the {sym} price…</div>}

      {data && (
        <div className={`grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr] lg:items-start transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="min-w-0 space-y-4">
            <section className="card space-y-3">
              <p className="text-sm font-medium text-ink-2">Spend</p>
              <label className="flex items-baseline gap-1 rounded-2xl bg-paper px-4 py-3">
                <span className="font-display text-[30px] font-extrabold text-ink-3">$</span>
                <input
                  aria-label="US dollars to spend"
                  inputMode="decimal"
                  enterKeyHint="done"
                  value={usdStr}
                  onChange={(e) => {
                    setUsdStr(e.target.value.replace(/[^\d.]/g, ""));
                    setDone(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                  className="min-w-0 flex-1 bg-transparent font-display text-[30px] font-extrabold tracking-[-0.03em] text-ink outline-none num"
                />
                <span className="shrink-0 text-[17px] font-bold text-ink-3">USDC</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {[25, 100, 500].map((v) => (
                  <button key={v} onClick={() => { setUsdStr(String(v)); setDone(null); }} className="chip min-h-9 px-3">
                    ${v}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 rounded-2xl bg-paper px-4 py-3">
                <TokenDot src={data.image} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink-2">You get about</p>
                  <p className="truncate font-display text-[24px] font-extrabold tracking-[-0.03em] text-ink num">
                    {tokens(data.swap.outTokens)} {sym}
                  </p>
                </div>
              </div>
              <p className="text-[13px] leading-snug text-ink-3">
                {data.swap.source === "jupiter"
                  ? `Best price on Jupiter right now${data.swap.route.length ? `, through ${data.swap.route.slice(0, 3).join(", ")}` : ""}${data.swap.priceImpactPct !== null ? `, ${data.swap.priceImpactPct.toFixed(2)}% price impact` : ""}.`
                  : "Priced from CoinGecko, because Jupiter couldn't be reached just now."}{" "}
                On devnet the swap fills from Parachute&apos;s test pool at that price, in test {sym}.
              </p>
            </section>

            <section className="card space-y-4">
              <div className="space-y-2">
                <p className="text-sm font-medium text-ink-2">Pay me if it falls more than</p>
                <Segmented wide label="Floor" options={[10, 20, 30] as const} value={floorPct as 10 | 20 | 30} onChange={(v) => { setFloorPct(v); setDone(null); }} render={(v) => `${v}%`} />
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium text-ink-2">For</p>
                <Segmented wide label="Length" options={[7, 30] as const} value={tenor as 7 | 30} onChange={(v) => { setTenor(v); setDone(null); }} render={(v) => `${v} days`} />
              </div>
              <div className="space-y-1.5">
                <FloorLine history={data.history} floor={floorPx} />
                <p className="text-[13px] leading-snug text-ink-2">Last 90 days of {sym}. Below the green line ({fmtPrice(floorPx)}), the floor pays.</p>
              </div>
            </section>
          </div>

          <section className="dark-panel space-y-4 rounded-[28px] p-5 md:p-6 lg:sticky lg:top-24">
            {f?.ok && !tooSmall ? (
              <>
                <div>
                  <p className="text-sm font-medium text-ink-2">You pay</p>
                  <div className="big text-[56px] text-ink md:text-[72px]">{fmtUsd(total)}</div>
                </div>
                <ul className="space-y-2.5 text-[15px] leading-snug text-ink-2">
                  <li>
                    <span className="font-semibold text-ink num">{fmtUsd(usd)}</span> buys about {tokens(data.swap.outTokens)} {sym}.
                  </li>
                  <li>
                    <span className="font-semibold text-ink num">{fmtUsd(f.cost)}</span> buys the floor.
                  </li>
                  <li>
                    If {sym} ends below <span className="font-semibold text-ink num">{fmtPrice(floorPx)}</span> on <span className="font-semibold text-ink">{ends}</span>, you get up to{" "}
                    <span className="font-semibold text-accent num">{fmtUsd(f.back, 0)}</span> back.
                  </li>
                </ul>
                <div className="hidden lg:block">{action}</div>
              </>
            ) : (
              <p className="text-[15px] leading-snug text-ink-2">{tooSmall ? "Spend between $5 and $5,000 on devnet." : f?.reason ?? "Pick a floor."}</p>
            )}
            {busy && <p className="hidden text-sm text-ink-2 lg:block">{busy}</p>}
            {err && !busy && <p className="hidden text-sm text-bad lg:block">{err}</p>}
          </section>
        </div>
      )}

      {data && (
        <div className="fixed inset-x-3 bottom-[calc(5.4rem+env(safe-area-inset-bottom))] z-20 lg:hidden">
          <div className="dark-panel space-y-2 rounded-[30px] border border-line p-2 shadow-[0_-10px_30px_rgb(0_0_0/0.55)]">
            {f?.ok && !tooSmall ? (
              <p className="truncate px-3 pt-1 text-[13px] text-ink-2 num">
                {tokens(data.swap.outTokens)} {sym} · paid up to <span className="font-bold text-accent">{fmtUsd(f.back, 0)}</span> if it falls {floorPct}%
              </p>
            ) : (
              <p className="px-3 pt-1 text-[13px] leading-snug text-ink-2">{tooSmall ? "Spend between $5 and $5,000 on devnet." : f?.reason ?? "Pick a floor."}</p>
            )}
            {(f?.ok && !tooSmall) || !publicKey ? action : null}
            {busy && <p className="truncate px-3 pb-1 text-xs text-ink-2">{busy}</p>}
            {err && !busy && <p className="px-3 pb-1 text-xs leading-snug text-bad">{err}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
