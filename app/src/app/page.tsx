"use client";
import Dock from "@/components/Dock";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useConnectSheet } from "@/components/WalletConnect";
import { labelNextPhoneTx, TX_FINISHED_EVENT, type TxDone } from "@/lib/deeplinkWallet";
import { PublicKey } from "@solana/web3.js";
import Attribution from "@/components/Attribution";
import More from "@/components/More";
import LiveCounter from "@/components/LiveCounter";
import StopLoss from "@/components/StopLoss";
import FloorChart from "@/components/FloorChart";
import { SlideToConfirm } from "@/components/ui";
import { buyIxs, planIxs, sendWith, walletFunds, fmtPrice, fmtUsd, pct, explorer, blinkLink, xPostLink, SignedQuote } from "@/lib/client";
import { policyPda } from "@/lib/onchain";
import { replay } from "@/lib/replay";
import { walletHoldings, fmtAmount } from "@/lib/holdings";
import { discounted, Streak, STREAK } from "@/lib/streak";
import { FLOOR_MAX, FLOOR_MIN, TENORS } from "@/lib/pricing";

type Q = {
  ok: boolean; reason?: string; rate: number; expPayout: number; pAny: number; pFull: number; z: number;
  token: { expPayout: number; pAny: number; windows: number; volNow: number };
  peer?: { expPayout: number; pAny: number; tokens: number };
  textbook: { expPayout: number; pAny: number };
  maxCoverUsd: number | null; tenor: number; floorPct: number; floorDrop: number; limitDrop: number;
};
type Data = {
  coin: { id: string; symbol: string; name: string; image: string; mint: string | null; price: number; marketCap: number; volume24h: number; change24h: number | null; source?: "coingecko" | "onchain" };
  tier: string; days: number; history: [number, number][]; grid: Q[]; plan: string; at: string; group: string | null; error?: string;
  young: { ageDays: number; hours: number; bucket: string; tokensInStudy: number } | null;
  onchain: {
    liquidityUsd: number; pools: number; holders: number | null; top10Pct: number | null;
    mintAuthority: string | null; freezeAuthority: string | null; gtScore: number | null; ageDays: number | null;
  } | null;
  refusal: string | null;
};

const PICKS: [string, string][] = [["bonk", "BONK"], ["dogwifcoin", "WIF"], ["solana", "SOL"], ["nvidia-xstock", "NVDAx"], ["tether-gold-tokens", "Gold"]];
const lengthWord = (t: number) => (t === 1 ? "1 day" : `${t} days`);

/** Turn hourly closes into one close per 24 hours, counting back from the latest. */
function dailyFromHourly(h: [number, number][]): [number, number][] {
  if (!h.length) return [];
  const out: [number, number][] = [];
  const last = h[h.length - 1][0];
  for (let t = last; t >= h[0][0]; t -= 86_400_000) {
    let best: [number, number] | null = null;
    for (const p of h) if (p[0] <= t && (!best || p[0] > best[0])) best = p;
    if (best && (!out.length || out[out.length - 1][0] !== best[0])) out.push(best);
  }
  return out.reverse();
}


/** A word in the summary you can tap to jump to its control. */
function Word({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-md text-accent underline decoration-accent/40 decoration-2 underline-offset-[5px] transition-colors hover:decoration-accent">
      {children}
    </button>
  );
}

/** What CoinGecko's onchain data says about the token, as the checks Parachute runs before it covers it. */
function OnchainCheck({ d }: { d: Data }) {
  const o = d.onchain!;
  const big = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`);
  const checks: { label: string; value: string; ok: boolean | null }[] = [
    { label: "In its pools", value: big(o.liquidityUsd), ok: o.liquidityUsd >= 50_000 },
    { label: "Traded today", value: big(d.coin.volume24h), ok: d.coin.volume24h >= 50_000 },
    { label: "Can mint more", value: o.mintAuthority ? "Yes" : "No", ok: !o.mintAuthority },
    { label: "Can freeze", value: o.freezeAuthority ? "Yes" : "No", ok: !o.freezeAuthority },
  ];
  if (o.top10Pct !== null) checks.push({ label: "Top 10 wallets", value: `${Math.round(o.top10Pct)}%`, ok: o.top10Pct <= 60 });
  if (o.holders !== null) checks.push({ label: "Holders", value: o.holders.toLocaleString("en-US"), ok: null });
  if (o.ageDays !== null) checks.push({ label: "First pool", value: o.ageDays < 2 ? `${Math.round(o.ageDays * 24)} hours ago` : `${Math.round(o.ageDays)} days ago`, ok: null });
  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-[18px] font-extrabold tracking-[-0.02em] text-ink">
          {d.coin.source === "onchain" ? `${d.coin.symbol} read from its pools` : `${d.coin.symbol} on Solana`}
        </h2>
        <span className="text-xs text-ink-3">CoinGecko onchain data, {o.pools} {o.pools === 1 ? "pool" : "pools"}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
        {checks.map((c) => (
          <div key={c.label} className="rounded-2xl bg-paper px-3 py-2.5">
            <div className="text-xs text-ink-3">{c.label}</div>
            <div className={`text-[15px] font-semibold num ${c.ok === false ? "text-bad" : "text-ink"}`}>{c.value}</div>
          </div>
        ))}
      </div>
      {d.young && (
        <p className="text-[13px] leading-relaxed text-ink-2">
          {d.coin.symbol} is in its {d.young.bucket} of trading. New tokens crash far more often, so its price leans on how{" "}
          {d.young.tokensInStudy} Solana tokens moved in their own first weeks, measured from CoinGecko history. It gets 1 or 7-day cover.
        </p>
      )}
      {d.coin.source === "onchain" && !d.young && (
        <p className="text-[13px] leading-relaxed text-ink-2">
          CoinGecko has no coin page for it yet, so it&apos;s priced from {d.days} days of its deepest pool and settles on the middle price of its three deepest pools, hour by hour.
        </p>
      )}
    </section>
  );
}

export default function Home() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tenor, setTenor] = useState(7);
  const [floorPct, setFloorPct] = useState(10);
  const [cover, setCover] = useState(1000);
  const [coverText, setCoverText] = useState("1,000");
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState("");
  const [fromWallet, setFromWallet] = useState<string | null>(null);
  const touched = useRef(false);
  const [usdcMint, setUsdcMint] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ sig: string; policy: string } | null>(null);
  const [streak, setStreak] = useState<Streak | null>(null);
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { open: openConnect } = useConnectSheet();

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setErr(null);
    setDone(null);
    try {
      const r = (await fetch(`/api/token?q=${encodeURIComponent(q)}`).then((r) => r.json())) as Data;
      if (r.error) throw new Error(r.error);
      setData(r);
      if ((r.group === "stock" || r.group === "rwa")) setTenor((t) => (t % 7 === 0 && t <= 14 ? t : 7));
      if (r.young) setTenor((t) => (t === 1 || t === 7 ? t : 7));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const setAmount = useCallback((n: number) => {
    setCover(n);
    setCoverText(n.toLocaleString("en-US"));
  }, []);

  useEffect(() => {
    // Explore and shared links open the page with the sentence filled in: /?token=bonk&days=7&floor=10&cover=1000
    const p = new URLSearchParams(window.location.search);
    const days = p.get("days");
    if (TENORS.includes(Number(days))) setTenor(Number(days));
    const f = Number(p.get("floor"));
    if (Number.isInteger(f) && f >= FLOOR_MIN && f <= FLOOR_MAX) setFloorPct(f);
    const c = Number(p.get("cover"));
    if (c >= 1 && c <= 100_000) setAmount(c);
    if (p.get("token")) touched.current = true;
    load(p.get("token") || "bonk");
    fetch("/api/vault")
      .then((r) => r.json())
      .then((v) => v.usdcMint && setUsdcMint(v.usdcMint))
      .catch(() => undefined);
  }, [load, setAmount]);

  // Wallet start: once a wallet connects, fill the sentence with its biggest token we can cover.
  useEffect(() => {
    if (!publicKey || touched.current) return;
    let live = true;
    walletHoldings(publicKey)
      .then((h) => {
        if (!live || !h.length || touched.current) return;
        const top = h.find((x) => x.listed) ?? h[0];
        setAmount(Math.min(100_000, Math.max(10, Math.round(top.usd / 10) * 10)));
        setFromWallet(`Filled in from your wallet: ${fmtAmount(top.amount)} ${top.symbol}, about ${fmtUsd(top.usd, 0)}.`);
        load(top.id);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [publicKey, load, setAmount]);

  // No-claim discount: read (and bring up to date) the wallet's streak of covers that ended without a payout.
  const loadStreak = useCallback((pk: PublicKey | null) => {
    if (!pk) return setStreak(null);
    fetch(`/api/streak?wallet=${pk.toBase58()}`)
      .then((r) => r.json())
      .then((s: Streak & { error?: string }) => setStreak(s.error ? null : s))
      .catch(() => setStreak(null));
  }, []);
  useEffect(() => loadStreak(publicKey), [publicKey, loadStreak]);

  const rows = useMemo(() => data?.grid.filter((q) => q.tenor === tenor) ?? [], [data, tenor]);
  const sel = rows.find((q) => q.floorPct === floorPct);
  // The price table shows the usual floors plus the one picked.
  const shown = useMemo(
    () => rows.filter((q) => [10, 20, 30, floorPct].includes(q.floorPct)),
    [rows, floorPct],
  );
  const lengths = data?.young ? [1, 7] : data?.group === "stock" || data?.group === "rwa" ? TENORS.filter((t) => t % 7 === 0) : TENORS;
  const sym = data?.coin.symbol.toUpperCase() ?? "";
  const floorPx = data && sel ? data.coin.price * (1 - sel.floorDrop) : 0;
  const ends = new Date((data ? Date.parse(data.at) : 0) + tenor * 86_400_000).toLocaleDateString("en", { month: "short", day: "numeric" });
  const dailyHistory = useMemo(
    () => (data ? (data.young ? dailyFromHourly(data.history) : data.history) : []),
    [data],
  );
  const past = useMemo(
    () => (data && sel ? replay(dailyHistory, tenor, { floorDrop: sel.floorDrop, limitDrop: sel.limitDrop }) : null),
    [data, dailyHistory, sel, tenor],
  );
  const overCap = !!sel && sel.maxCoverUsd !== null && cover > sel.maxCoverUsd;
  const price = sel ? discounted(sel.rate, cover, streak) : 0;
  // Auto-renew: how many covers in a row to pay for now. Each one is priced fresh when it
  // starts, and never above maxPremium; the budget is that cap times the count.
  const [renew, setRenew] = useState(0);
  const maxPremium = Math.max(price + 0.01, Math.ceil(price * 1.25 * 100) / 100);
  const budget = renew ? Math.round(maxPremium * renew * 100) / 100 : 0;
  const payNow = renew ? budget : price;
  // What the connected wallet holds on devnet, so the page can offer test funds before Buy
  // rather than letting the wallet warn that the transaction would fail.
  const [funds, setFunds] = useState<{ sol: number; usdc: number } | null>(null);
  const [fauceting, setFauceting] = useState(false);
  const loadFunds = useCallback(async () => {
    if (!publicKey || !usdcMint) return setFunds(null);
    setFunds(await walletFunds(connection, publicKey, new PublicKey(usdcMint)).catch(() => null));
  }, [connection, publicKey, usdcMint]);
  useEffect(() => {
    loadFunds();
  }, [loadFunds]);
  const needFunds = !!publicKey && !!funds && (funds.usdc < payNow || funds.sol < 0.004);
  async function getTestFunds() {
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
  const saved = sel ? cover * sel.rate - price : 0;
  const weekdayOnly = data?.group === "stock" || data?.group === "rwa";

  function edit() {
    touched.current = true;
    setFromWallet(null);
  }

  // On an iPhone the wallet brings you back in a new tab. When this tab hears the buy finished
  // there, it stops waiting and shows the result too.
  const pendingPolicy = useRef<string | null>(null);
  useEffect(() => {
    function finished(e: Event) {
      const d = (e as CustomEvent<TxDone>).detail;
      setBusy(null);
      if (d.ok) {
        setErr(null);
        setDone({ sig: d.signature ?? "", policy: pendingPolicy.current ?? "" });
      } else setErr(d.error ?? "It didn't go through.");
      loadStreak(publicKey);
      loadFunds();
    }
    window.addEventListener(TX_FINISHED_EVENT, finished);
    return () => window.removeEventListener(TX_FINISHED_EVENT, finished);
  }, [publicKey, loadStreak, loadFunds]);

  async function buy() {
    if (!publicKey || !data || !sel || !usdcMint || overCap) return;
    setBusy("Getting a signed quote from fresh CoinGecko prices…");
    setErr(null);
    try {
      const sq = (await fetch("/api/quote", {
        method: "POST",
        body: JSON.stringify({ coin: data.coin.id, tenor, floorPct, coverUsd: cover, buyer: publicKey.toBase58() }),
      }).then((r) => r.json())) as SignedQuote & { error?: string };
      if (sq.error) throw new Error(sq.error);
      setBusy("Approve in your wallet…");
      pendingPolicy.current = policyPda(BigInt(sq.quote.policyId)).toBase58();
      labelNextPhoneTx(renew ? `Your ${sym} cover, renewing ${renew} times` : `Your ${sym} cover`);
      const ixs = renew
        ? planIxs(sq, new PublicKey(usdcMint), {
            floorPct, tenorDays: tenor,
            maxPremium: BigInt(Math.round(maxPremium * 1e6)), budget: BigInt(Math.round(budget * 1e6)),
          }).ixs
        : buyIxs(sq, new PublicKey(usdcMint));
      const sig = await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), ixs);
      setDone({ sig, policy: policyPda(BigInt(sq.quote.policyId)).toBase58() });
      loadStreak(publicKey);
      loadFunds();
    } catch (e) {
      const m = (e as Error).message;
      setErr(m);
      loadFunds();
    } finally {
      setBusy(null);
    }
  }

  // Tapping the length or floor in the sentence takes you to its control.
  function goTo(id: string) {
    edit();
    setPicker(false);
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.focus({ preventScroll: true });
  }
  const back = sel ? cover * (sel.limitDrop - sel.floorDrop) : 0;
  // Stocks and gold are only sold on weekdays: no floor helps then, so say when it opens.
  const closedToday = !!sel && !sel.ok && /weekdays only/.test(sel.reason ?? "");
  // When a floor isn't offered, point to the closest one that is.
  const nearest = sel && !sel.ok
    ? rows.filter((q) => q.ok).sort((a, b) => Math.abs(a.floorPct - floorPct) - Math.abs(b.floorPct - floorPct))[0]
    : undefined;
  const why = (q: Q) =>
    /bet, not insurance/.test(q.reason ?? "")
      ? `A drop that small happens too often (${pct(q.pAny, 0)} of the time) to insure.`
      : /full limit/.test(q.reason ?? "")
        ? "A crash that deep is too likely for the vault to cover."
        : q.reason ?? "";
  const chg = data?.coin.change24h ?? null;
  const step = cover < 1000 ? 100 : cover < 10_000 ? 500 : 1000;
  const bump = (d: number) => {
    edit();
    setAmount(Math.min(100_000, Math.max(10, Math.round((cover + d * step) / step) * step)));
  };

  const buyAction = !data || !sel ? null : (!publicKey ? (
                      <button onClick={openConnect} className="btn-accent w-full">
                        Connect a wallet to buy
                      </button>
                    ) : needFunds ? (
                      <div className="space-y-2">
                        <p className="text-sm text-ink-2">
                          {funds && funds.usdc < payNow ? `You need ${fmtUsd(payNow)} of test USDC.` : "You need a little devnet SOL for the fee."} It&apos;s free on devnet.
                        </p>
                        <button onClick={getTestFunds} disabled={fauceting} className="btn-accent w-full">
                          {fauceting ? "Sending…" : "Get test USDC"}
                        </button>
                      </div>
                    ) : done ? (
                      <div className="space-y-2 rounded-2xl bg-green/20 p-4">
                        <p className="text-[17px] font-bold text-ink">You&apos;re covered{renew ? `, and it renews ${renew} times` : ""}</p>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                          <Link href="/policies" className="font-semibold text-accent underline">
                            See your covers
                          </Link>
                          <a className="text-ink-2 underline" href={done.policy ? explorer("address", done.policy) : explorer("tx", done.sig)} target="_blank" rel="noreferrer">
                            On Solana
                          </a>
                          <a
                            className="text-ink-2 underline"
                            href={xPostLink(`I put a ${floorPct}% floor under my ${sym} for ${lengthWord(tenor)} with Parachute. Get one on yours:`, blinkLink(location.origin, data.coin.id, tenor === 1 ? 1 : 7))}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Post on X
                          </a>
                        </div>
                      </div>
                    ) : (
                      <SlideToConfirm
                        label={overCap ? `Max cover is ${fmtUsd(sel.maxCoverUsd!, 0)}` : renew ? "Slide to start" : "Slide to buy cover"}
                        right={overCap ? undefined : fmtUsd(payNow)}
                        onConfirm={buy}
                        disabled={!usdcMint || overCap}
                        busy={busy}
                      />
                    ));

  return (
    <div className="space-y-4 md:space-y-5">
      {/* Token: tap to change it. */}
      <section className="space-y-3 px-1">
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              setPicker((v) => !v);
              setQuery("");
            }}
            aria-expanded={picker}
            aria-label="Change token"
            className="flex min-h-14 items-center gap-3 rounded-full bg-sunk py-1.5 pl-1.5 pr-4 transition-transform duration-150 active:scale-[0.98]"
          >
            {data?.coin.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.coin.image} alt="" width={44} height={44} className="h-11 w-11 rounded-full bg-paper" />
            ) : (
              <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-paper font-display text-sm font-extrabold text-ink-2">
                {sym ? sym.slice(0, 2) : ""}
              </span>
            )}
            <span className="text-left">
              <span className="block text-[17px] font-bold leading-tight text-ink">{loading ? "Loading…" : sym || "Pick a token"}</span>
              <span className="block max-w-[9rem] truncate text-xs text-ink-3">{data?.coin.name ?? "Any Solana token"}</span>
            </span>
            <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none" className={`ml-1 text-ink-3 transition-transform ${picker ? "rotate-180" : ""}`}>
              <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {data && (
            <div className="ml-auto text-right">
              <div className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-ink num">{fmtPrice(data.coin.price)}</div>
              {chg !== null && (
                <div className={`text-sm font-semibold num ${chg < 0 ? "text-bad" : "text-good"}`}>
                  {chg > 0 ? "+" : ""}
                  {chg.toFixed(1)}% today
                </div>
              )}
            </div>
          )}
        </div>

        {picker && (
          <div className="sheet space-y-3 rounded-[28px] p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!query.trim()) return;
                edit();
                setPicker(false);
                load(query);
              }}
              className="flex gap-2"
            >
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name, symbol or mint address"
                className="field min-w-0 flex-1"
              />
              <button className="btn-primary">Use</button>
            </form>
            <div className="flex flex-wrap gap-2">
              {PICKS.map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => {
                    edit();
                    setPicker(false);
                    load(id);
                  }}
                  className="chip"
                >
                  {label}
                </button>
              ))}
              <Link href="/explore" className="flex min-h-10 items-center px-2 text-sm font-semibold text-accent-ink">
                All markets →
              </Link>
            </div>
          </div>
        )}

        {/* The plain-words version of the cover. Tap a green word to jump to its control. */}
        <h1 className="text-[20px] font-bold leading-[1.45] tracking-[-0.02em] text-ink sm:text-[26px] md:text-[34px]">
          Protect <Word onClick={() => goTo("amount-card")}>{fmtUsd(cover, 0)}</Word> of {sym || "a token"} for{" "}
          <Word onClick={() => goTo("length-ctl")}>{lengthWord(tenor)}</Word>. If it falls more than{" "}
          <Word onClick={() => goTo("floor-card")}>{floorPct}%</Word>, you get paid.
        </h1>
        {fromWallet && <p className="text-sm text-good">{fromWallet}</p>}
      </section>

      {err && !data && <div className="rounded-2xl bg-bad/15 px-4 py-3 text-sm text-bad">{err}</div>}
      {loading && !data && <div className="px-1 text-sm text-ink-2">Reading a year of prices from CoinGecko…</div>}

      {data && sel && (
        <>
          <div className={`grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr] lg:items-start transition-opacity ${loading ? "opacity-50" : ""}`}>
            {/* The floor: drag the line on the chart. */}
            <section id="floor-card" tabIndex={-1} className="card min-w-0 space-y-3 outline-none md:space-y-4">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink-2">Paid if {sym} falls more than</p>
                  {/* Step the floor one percent at a time: easy with a thumb. */}
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="1% less"
                      disabled={floorPct <= FLOOR_MIN}
                      onClick={() => {
                        edit();
                        setFloorPct(Math.max(FLOOR_MIN, floorPct - 1));
                      }}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink transition-transform active:scale-95 disabled:opacity-30"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M5 12h14" /></svg>
                    </button>
                    <div className="big min-w-[2.4ch] text-center text-[52px] leading-none text-ink num md:text-[80px]">{floorPct}%</div>
                    <button
                      type="button"
                      aria-label="1% more"
                      disabled={floorPct >= FLOOR_MAX}
                      onClick={() => {
                        edit();
                        setFloorPct(Math.min(FLOOR_MAX, floorPct + 1));
                      }}
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink transition-transform active:scale-95 disabled:opacity-30"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M5 12h14M12 5v14" /></svg>
                    </button>
                  </div>
                </div>
                <p className="text-sm text-ink-2 num sm:pb-2 sm:text-right">
                  That&apos;s below <span className="font-semibold text-ink">{fmtPrice(floorPx)}</span> on {ends}
                </p>
              </div>
              <FloorChart
                history={data.history}
                price={data.coin.price}
                tenor={tenor}
                floorPct={floorPct}
                limitPct={sel.limitDrop * 100}
                cover={cover}
                min={FLOOR_MIN}
                max={FLOOR_MAX}
                onFloor={(f) => {
                  edit();
                  setFloorPct(f);
                }}
                windows={past && past.total >= 2 ? past.windows : []}
                symbol={sym}
              />
              {/* The same floor as a plain slider, the width of the card. */}
              <div className="space-y-1">
                <input
                  type="range"
                  min={FLOOR_MIN}
                  max={FLOOR_MAX}
                  step={1}
                  value={floorPct}
                  onChange={(e) => {
                    edit();
                    setFloorPct(Number(e.target.value));
                  }}
                  aria-label={`How far ${sym} has to fall`}
                  className="floor-range w-full"
                />
                <div className="flex justify-between text-xs text-ink-3">
                  <span>{FLOOR_MIN}%: pays sooner, costs more</span>
                  <span>{FLOOR_MAX}%</span>
                </div>
              </div>
              <div id="length-ctl" tabIndex={-1} role="group" aria-label="Length" className="flex gap-1 rounded-full bg-sunk p-1 outline-none">
                {lengths.map((t) => (
                  <button
                    key={t}
                    aria-pressed={tenor === t}
                    onClick={() => {
                      edit();
                      setTenor(t);
                    }}
                    className={`min-h-11 flex-1 rounded-full text-sm font-semibold num transition-[background-color,color] duration-150 ${tenor === t ? "seg-on" : "text-ink-2 hover:text-ink"}`}
                  >
                    {t}d
                  </button>
                ))}
              </div>
              {past && past.total >= 2 && (
                <p className="text-[13px] leading-relaxed text-ink-2">
                  <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-bad/25 align-middle" aria-hidden="true" />
                  It would have paid in <span className="font-semibold text-ink num">{past.paid}</span> of the last {past.total} {past.unit}s
                  {past.best && (
                    <>
                      , most of all {fmtUsd(past.best.pay * cover, 0)} in the {past.unit} of{" "}
                      {new Date(past.best.start).toLocaleDateString("en", { month: "short", day: "numeric" })}
                    </>
                  )}
                  .
                </p>
              )}
            </section>

            <div className="min-w-0 space-y-4">
              {/* The amount: one compact row, with quick picks under it. */}
              <section id="amount-card" tabIndex={-1} className="card space-y-3 py-4 outline-none md:py-5">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-ink-2">Protect</span>
                  <div className="ml-auto flex items-center gap-1.5">
                    <button onClick={() => bump(-1)} aria-label="Less" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sunk text-xl font-semibold text-ink active:scale-95">
                      −
                    </button>
                    <label className="flex min-w-[6.5rem] items-baseline justify-center rounded-2xl bg-paper px-3 py-1.5 text-ink">
                      <span className="text-[22px] font-bold text-ink-3">$</span>
                      <input
                        aria-label="Amount to protect in US dollars"
                        inputMode="numeric"
                        enterKeyHint="done"
                        onFocus={(e) => {
                          const el = e.currentTarget;
                          requestAnimationFrame(() => el.setSelectionRange(0, el.value.length));
                        }}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                        value={coverText}
                        onChange={(e) => {
                          edit();
                          const t = e.target.value.replace(/[^0-9]/g, "").slice(0, 6);
                          const n = Number(t);
                          setCoverText(t ? n.toLocaleString("en-US") : "");
                          if (n >= 1) setCover(n);
                        }}
                        style={{ width: `${Math.max(1, coverText.length) * 0.62 + 0.1}em` }}
                        className="min-w-0 bg-transparent p-0 text-[22px] font-bold text-ink outline-none num"
                      />
                    </label>
                    <button onClick={() => bump(1)} aria-label="More" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sunk text-xl font-semibold text-ink active:scale-95">
                      +
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[100, 500, 1000, 5000].map((n) => (
                    <button
                      key={n}
                      onClick={() => {
                        edit();
                        setAmount(n);
                      }}
                      className={`chip min-h-9 px-0 text-[13px] ${cover === n ? "seg-on" : ""}`}
                    >
                      ${n >= 1000 ? `${n / 1000}K` : n}
                    </button>
                  ))}
                </div>
                {sel.maxCoverUsd !== null && cover > sel.maxCoverUsd && (
                  <p className="text-[13px] text-warn">The most you can protect on {sym} is {fmtUsd(sel.maxCoverUsd, 0)}.</p>
                )}
              </section>

              {/* Auto-renew: a new cover starts each time the last one ends, from a budget paid once. */}
              {sel.ok && (
                <section className="card space-y-3 py-4 md:py-5">
                  <div>
                    <p className="text-sm font-medium text-ink">Keep it going</p>
                    <p className="text-xs text-ink-3">A new cover starts each time this one ends, on the same terms.</p>
                  </div>
                  <div role="group" aria-label="How many covers in a row" className="flex gap-1 rounded-full bg-sunk p-1">
                    {[0, 4, 8, 12].map((n) => (
                      <button
                        key={n}
                        aria-pressed={renew === n}
                        onClick={() => setRenew(n)}
                        className={`min-h-11 flex-1 rounded-full text-[13px] font-semibold num transition-[background-color,color] duration-150 ${renew === n ? "seg-on" : "text-ink-2 hover:text-ink"}`}
                      >
                        {n ? `${n} times` : "Once"}
                      </button>
                    ))}
                  </div>
                  {renew > 0 && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-y-1 text-sm num">
                        <span className="text-ink-2">Each {lengthWord(tenor)}</span>
                        <span className="text-right text-ink">{fmtUsd(price)} today</span>
                        <span className="text-ink-2">Never more than</span>
                        <span className="text-right text-ink">{fmtUsd(maxPremium)} each</span>
                        <span className="text-ink-2">You put in now</span>
                        <span className="text-right font-bold text-ink">{fmtUsd(budget)}</span>
                      </div>
                      <p className="text-xs leading-snug text-ink-3">
                        {fmtUsd(budget)} is the most you can spend. It pays for at least {renew} covers, {renew * tenor} days in all. Stop any
                        time on Covers and you get back what&apos;s left.
                      </p>
                    </div>
                  )}
                </section>
              )}

              {/* What you get back, and the buy. */}
              <section className="dark-panel space-y-4 rounded-[28px] p-5 md:p-6">
                {!sel.ok ? (
                  <div className="space-y-3">
                    <p className="text-[17px] font-semibold text-ink">
                      {closedToday ? `${sym} can be covered again on Monday` : data.refusal ? `${sym} can't be covered` : `Not offered at ${floorPct}% for ${lengthWord(tenor)}`}
                    </p>
                    <p className="text-sm leading-snug text-ink-2">
                      {closedToday ? "Its market trades on weekdays, so cover is sold Monday to Friday and always ends on a trading day." : why(sel)}
                    </p>
                    {closedToday ? (
                      <button
                        onClick={() => {
                          edit();
                          load("bonk");
                        }}
                        className="btn-accent w-full"
                      >
                        Try BONK
                      </button>
                    ) : (
                      nearest && (
                        <button
                          onClick={() => {
                            edit();
                            setFloorPct(nearest.floorPct);
                          }}
                          className="btn-accent w-full"
                        >
                          Use a {nearest.floorPct}% floor
                        </button>
                      )
                    )}
                  </div>
                ) : (
                  <>
                    <div>
                      <p className="text-sm text-ink-2">
                        If {sym} ends below {fmtPrice(floorPx)} on {ends}, you get up to
                      </p>
                      <div className="big text-[56px] text-accent md:text-[64px]">{fmtUsd(back, 0)}</div>
                    </div>
                    <div className="flex items-baseline justify-between border-t border-line pt-3 text-sm">
                      <span className="text-ink-2">It costs</span>
                      <span className="num">
                        {saved >= 0.01 && <s className="mr-2 text-ink-3">{fmtUsd(cover * sel.rate)}</s>}
                        <span className="text-[20px] font-bold text-ink">{fmtUsd(price)}</span>
                      </span>
                    </div>
                    {saved >= 0.01 && streak ? (
                      <p className="text-xs text-good">
                        {Math.round(streak.discount * 100)}% no-claim discount: your last {streak.streak} {streak.streak === 1 ? "cover" : "covers"} ended without a payout.
                      </p>
                    ) : (
                      <p className="text-xs text-ink-3">
                        Each cover that ends without a payout takes {STREAK.perCover * 100}% off your next one, up to {STREAK.max * 100}%.
                      </p>
                    )}
                    <div className="hidden lg:block">{buyAction}</div>
                  </>
                )}
                {busy && <p className="hidden text-xs text-ink-2 lg:block">{busy}</p>}
                {err && !busy && <p className="hidden text-[13px] leading-snug text-bad lg:block">{err}</p>}
              </section>
            </div>
          </div>

          {/* On a phone the buy sits in the dock at the bottom, on top of the tabs. */}
          <Dock>
              {sel.ok ? (
                <>
                  <p className="truncate px-3 pt-1 text-[13px] text-ink-2 num">
                    {renew ? (
                      <>
                        Renews {renew} times · <span className="font-bold text-accent">{fmtUsd(budget)}</span> now, unspent comes back
                      </>
                    ) : (
                      <>
                        Up to <span className="font-bold text-accent">{fmtUsd(back, 0)}</span> back if {sym} falls {floorPct}% in {lengthWord(tenor)}
                      </>
                    )}
                  </p>
                  {buyAction}
                </>
              ) : (
                <div className="flex items-center gap-3 px-2 py-1">
                  <p className="min-w-0 flex-1 text-[13px] leading-snug text-ink-2">
                    {closedToday ? `${sym} can be covered again on Monday.` : `Not offered at ${floorPct}% for ${lengthWord(tenor)}.`}
                  </p>
                  {!closedToday && nearest && (
                    <button
                      onClick={() => {
                        edit();
                        setFloorPct(nearest.floorPct);
                      }}
                      className="btn-accent min-h-11 shrink-0 px-5"
                    >
                      Use {nearest.floorPct}%
                    </button>
                  )}
                </div>
              )}
              {busy && <p className="truncate px-3 pb-1 text-xs text-ink-2">{busy}</p>}
              {err && !busy && <p className="px-3 pb-1 text-xs leading-snug text-bad">{err}</p>}
          </Dock>

          <LiveCounter />
          {past && past.total >= 2 && <StopLoss history={dailyHistory} tenor={tenor} floorPct={floorPct} symbol={sym} lengthWord={lengthWord(tenor)} />}
          {data.onchain && <OnchainCheck d={data} />}
          {weekdayOnly && (
            <p className="px-1 text-xs text-ink-3">
              {data.coin.name} tracks an asset that trades on weekdays, so it gets 7 or 14-day cover, bought on a weekday, and is priced on its own history.
            </p>
          )}

          {sel && (
            <More label="How this price was made">
              <div className="grid gap-8 md:grid-cols-2 text-sm">
                <div className="space-y-3">
                  <h3 className="font-medium text-ink">Floors for {lengthWord(tenor)}</h3>
                  <table className="w-full num">
                    <thead className="text-xs text-ink-3">
                      <tr>
                        <th className="text-left font-normal pb-2">Floor</th>
                        <th className="text-right font-normal pb-2">Per $1,000</th>
                        <th className="text-right font-normal pb-2">Textbook</th>
                        <th className="text-right font-normal pb-2">Chance it pays</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((q) => (
                        <tr key={q.floorPct} className={`border-t border-line ${q.floorPct === floorPct ? "text-accent-ink" : ""}`}>
                          <td className="py-2">
                            −{Math.round(q.floorDrop * 100)}% to −{Math.round(q.limitDrop * 100)}%
                          </td>
                          <td className="text-right">{q.ok ? fmtUsd(q.rate * 1000) : "refused"}</td>
                          <td className="text-right text-ink-3">{Number.isFinite(q.textbook.expPayout) ? fmtUsd(Math.max(q.textbook.expPayout * 1.3, 0.002) * 1000) : "–"}</td>
                          <td className="text-right">{pct(q.pAny)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-xs text-ink-3">
                    Each floor pays the fall below it, down to the second number. Textbook: the bell-curve model most option
                    calculators use, with the same margin.
                  </p>
                </div>
                <div className="space-y-3">
                  <h3 className="font-medium text-ink">The selected floor</h3>
                  <div className="grid grid-cols-2 gap-y-1.5 num">
                    <span className="text-ink-2">{data.coin.symbol.toUpperCase()}&apos;s own history</span>
                    <span className="text-right">{pct(sel.token.expPayout, 2)} expected payout</span>
                    <span className="text-ink-2">Similar-size tokens{sel.peer ? ` (${sel.peer.tokens})` : ""}</span>
                    <span className="text-right">{sel.peer ? `${pct(sel.peer.expPayout, 2)} expected payout` : "none yet"}</span>
                    <span className="text-ink-2">Weight on its own history</span>
                    <span className="text-right">{pct(sel.z, 0)}</span>
                    <span className="text-ink-2">Blended, plus 30% margin</span>
                    <span className="text-right">{pct(sel.rate, 2)} of cover</span>
                    <span className="text-ink-2">Chance of a full payout</span>
                    <span className="text-right">{pct(sel.pFull, 1)}</span>
                  </div>
                  <p className="text-xs text-ink-3">
                    {data.coin.name}: {data.tier} cap, {data.days} days of CoinGecko history. It settles on the average price over
                    the last {tenor <= 1 ? "6" : "24"} hours, so one trade at the last minute can&apos;t decide it.
                  </p>
                </div>
              </div>
            </More>
          )}
          <Attribution what="Prices" />
        </>
      )}
    </div>
  );
}
