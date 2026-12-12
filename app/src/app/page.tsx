"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useConnectSheet } from "@/components/WalletConnect";
import { labelNextPhoneTx } from "@/lib/deeplinkWallet";
import { PublicKey } from "@solana/web3.js";
import Attribution from "@/components/Attribution";
import More from "@/components/More";
import FloorChart from "@/components/FloorChart";
import { buyIxs, sendWith, walletFunds, fmtPrice, fmtUsd, pct, explorer, SignedQuote } from "@/lib/client";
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

/** The caption printed under a blank, like a field label on a paper form. */
function Cap({ children }: { children: string }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-[calc(100%+4px)] hidden -translate-x-1/2 whitespace-nowrap font-sans text-xs font-medium leading-none tracking-normal text-ink-3 md:block">
      {children}
    </span>
  );
}

const BLANK =
  "relative inline-block whitespace-nowrap rounded-[0.35em] bg-accent/[0.08] px-[0.22em] leading-[1.25] text-accent transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-accent/[0.14]";

/** A blank in the sentence: a word you can change, shown as a blue pill. */
function Blank({ cap, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { cap: string }) {
  return (
    <button {...props} className={`${BLANK} active:bg-accent/[0.18]`}>
      {children}
      <Cap>{cap}</Cap>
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
    <section className="space-y-3 rounded-[22px] bg-surface p-5">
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
  const past = useMemo(
    () => (data && sel ? replay(data.history, tenor, { floorDrop: sel.floorDrop, limitDrop: sel.limitDrop }) : null),
    [data, sel, tenor],
  );
  const price = sel ? discounted(sel.rate, cover, streak) : 0;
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
  const needFunds = !!publicKey && !!funds && (funds.usdc < price || funds.sol < 0.003);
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
  const handleLabel = sel ? `−${floorPct}% · ${sel.ok ? fmtUsd(price) : "no cover"}` : "";
  const weekdayOnly = data?.group === "stock" || data?.group === "rwa";

  function edit() {
    touched.current = true;
    setFromWallet(null);
  }

  async function buy() {
    if (!publicKey || !data || !sel || !usdcMint) return;
    setBusy("Getting a signed quote from fresh CoinGecko prices…");
    setErr(null);
    try {
      const sq = (await fetch("/api/quote", {
        method: "POST",
        body: JSON.stringify({ coin: data.coin.id, tenor, floorPct, coverUsd: cover, buyer: publicKey.toBase58() }),
      }).then((r) => r.json())) as SignedQuote & { error?: string };
      if (sq.error) throw new Error(sq.error);
      setBusy("Approve the purchase in your wallet…");
      labelNextPhoneTx(`Your ${sym} cover`);
      const sig = await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), buyIxs(sq, new PublicKey(usdcMint)));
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

  return (
    <div className="space-y-6 pb-[calc(10rem+env(safe-area-inset-bottom))] lg:pb-0">
      <section className="space-y-4">
        {data && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={data.coin.image} alt="" width={20} height={20} className="h-5 w-5 rounded-full" />
            <span>{data.coin.name}</span>
            <span className="font-semibold text-ink num">{fmtPrice(data.coin.price)}</span>
            {chg !== null && <span className={`num ${chg < 0 ? "text-bad" : "text-good"}`}>{chg > 0 ? "+" : ""}{chg.toFixed(1)}% today</span>}
          </div>
        )}
        {fromWallet && <p className="text-sm text-good">{fromWallet}</p>}
        <h1 className="max-w-5xl text-[26px] font-bold leading-[1.6] tracking-[-0.025em] text-ink sm:text-[32px] md:text-[48px] md:leading-[1.75]">
          Protect{" "}
          <span className={`${BLANK} cursor-text focus-within:bg-accent/[0.16] focus-within:shadow-[inset_0_0_0_2px_rgb(47_91_255/0.55)]`}>
          $<span className="inline-grid">
          {/* An invisible copy of the number sizes the box to exactly what's typed. */}
          <span aria-hidden="true" className="invisible col-start-1 row-start-1 whitespace-pre num">{coverText || "0"}</span>
          <input
            size={1}
            aria-label="Amount to protect in US dollars"
            inputMode="numeric"
            enterKeyHint="done"
            // Tapping the amount selects all of it, so typing replaces it.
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
            className="col-start-1 row-start-1 w-full min-w-0 bg-transparent p-0 text-accent outline-none num focus-visible:outline-none"
          />
          </span>
          <Cap>amount</Cap>
          </span>{" "}
          of{" "}
          <Blank
            cap="token"
            aria-label="Change token"
            aria-expanded={picker}
            onClick={() => {
              setPicker((v) => !v);
              setQuery("");
            }}
          >
            {loading ? "…" : sym || "a token"}
          </Blank>{" "}
          for{" "}
          <Blank cap="length" aria-label="Change length" onClick={() => goTo("length-ctl")}>
            {lengthWord(tenor)}
          </Blank>
          . If it falls more than{" "}
          <Blank cap="floor" aria-label="Change floor" onClick={() => goTo("floor-range")}>
            {floorPct}%
          </Blank>
          , I get paid.
        </h1>
        {picker && (
          <div className="card max-w-xl space-y-3">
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
                className="flex-1 rounded-full border border-line-strong bg-paper px-4 py-3 text-base outline-none focus:border-accent"
              />
              <button className="rounded-full bg-ink px-5 text-sm font-semibold text-paper transition-colors hover:bg-ink/85">Use</button>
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
                  className="min-h-11 rounded-full bg-paper px-4 text-sm font-medium text-ink transition-colors hover:bg-sunk"
                >
                  {label}
                </button>
              ))}
              <Link href="/explore" className="flex min-h-11 items-center px-2 text-sm font-medium text-accent">
                See every token →
              </Link>
            </div>
          </div>
        )}
        {!picker && <p className="text-sm text-ink-3">Tap a blue word to change it, or drag the floor on the chart.</p>}
      </section>

      {err && <div className="hidden rounded-2xl bg-bad/[0.08] px-4 py-3 text-sm text-bad lg:block">{err}</div>}
      {loading && !data && <div className="text-sm text-ink-2">Reading a year of prices from CoinGecko…</div>}

      {data && sel && (
        <>
          <div className={`grid gap-5 lg:grid-cols-[1.55fr_1fr] lg:items-start transition-opacity ${loading ? "opacity-50" : ""}`}>
            <div className="space-y-4 lg:pt-1">
              <FloorChart
                history={data.history}
                price={data.coin.price}
                tenor={tenor}
                floorPct={floorPct}
                min={FLOOR_MIN}
                max={FLOOR_MAX}
                onFloor={(f) => {
                  edit();
                  setFloorPct(f);
                }}
                label={handleLabel}
                windows={past?.windows ?? []}
                symbol={sym}
              />
              {past && past.total > 0 && (
                <p className="text-sm text-ink-2">
                  <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm bg-bad/[0.2] align-middle" aria-hidden="true" />
                  This cover would have paid in <span className="font-semibold text-ink num">{past.paid}</span> of the last{" "}
                  {past.total} {past.unit}s
                  {past.best && (
                    <>
                      , most of all {fmtUsd(past.best.pay * cover, 0)} in the {past.unit} of{" "}
                      {new Date(past.best.start).toLocaleDateString("en", { month: "short", day: "numeric" })}
                    </>
                  )}
                  .
                </p>
              )}
              <Attribution what="Prices" />
            </div>

            <div className="space-y-3">
              <div className="card space-y-1">
                <p className="text-[15px] text-ink-2">Paid if {sym || "it"} falls more than</p>
                <div className="font-display text-[44px] font-extrabold leading-none tracking-[-0.04em] text-ink num md:text-[56px] lg:text-[72px]">{floorPct}%</div>
                <input
                  id="floor-range"
                  type="range"
                  aria-label="Floor: how far it can fall before you get paid"
                  min={FLOOR_MIN}
                  max={FLOOR_MAX}
                  step={1}
                  value={floorPct}
                  onChange={(e) => {
                    edit();
                    setFloorPct(Number(e.target.value));
                  }}
                  className="floor-range w-full"
                />
                <p className="text-sm text-ink-2 num">
                  Below {fmtPrice(floorPx)} on {ends}
                </p>
              </div>

              <div id="length-ctl" tabIndex={-1} role="group" aria-label="Length" className="flex gap-0.5 rounded-2xl bg-sunk p-1 outline-none">
                {lengths.map((t) => (
                  <button
                    key={t}
                    aria-pressed={tenor === t}
                    onClick={() => {
                      edit();
                      setTenor(t);
                    }}
                    className={`min-h-11 flex-1 rounded-xl text-sm font-semibold num transition-[background-color,color,box-shadow] duration-150 ${
                      tenor === t ? "bg-paper text-ink shadow-[0_1px_4px_rgb(13_15_20/0.12)]" : "text-ink-2 hover:text-ink"
                    }`}
                  >
                    {t}d
                  </button>
                ))}
              </div>

              <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-paper px-5 pb-[calc(0.9rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_-12px_rgb(13_15_20/0.15)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[50vh] after:bg-paper lg:static lg:rounded-[22px] lg:border lg:p-5 lg:shadow-none lg:after:hidden">
                {!sel.ok ? (
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-ink">
                        {closedToday ? `${sym} can be covered again on Monday` : data.refusal ? `${sym} can't be covered` : `Not offered at ${floorPct}% for ${lengthWord(tenor)}`}
                      </p>
                      <p className="text-[13px] leading-snug text-ink-2">
                        {closedToday ? "Its market trades on weekdays, so cover is sold Monday to Friday and always ends on a trading day." : why(sel)}
                      </p>
                    </div>
                    {closedToday ? (
                      <button
                        onClick={() => {
                          edit();
                          load("bonk");
                        }}
                        className="min-h-12 shrink-0 rounded-full bg-ink px-5 text-[15px] font-bold text-paper transition-transform duration-150 active:scale-[0.97]"
                      >
                        Try BONK
                      </button>
                    ) : nearest && (
                      <button
                        onClick={() => {
                          edit();
                          setFloorPct(nearest.floorPct);
                        }}
                        className="min-h-12 shrink-0 rounded-full bg-ink px-5 text-[15px] font-bold text-paper transition-transform duration-150 active:scale-[0.97]"
                      >
                        Use {nearest.floorPct}%
                      </button>
                    )}
                  </div>
                ) : needFunds ? (
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-ink">
                        {funds && funds.usdc < price ? `You need ${fmtUsd(price)} of test USDC` : "You need a little devnet SOL for the fee"}
                      </p>
                      <p className="text-[13px] leading-snug text-ink-2">It&apos;s free on devnet: 1,000 test USDC, plus SOL for fees.</p>
                    </div>
                    <button
                      onClick={getTestFunds}
                      disabled={fauceting}
                      className="min-h-12 shrink-0 rounded-full bg-accent px-5 text-[15px] font-bold text-white transition-transform duration-150 active:scale-[0.97] disabled:opacity-50"
                    >
                      {fauceting ? "Sending…" : "Get test USDC"}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="font-display text-[26px] font-extrabold leading-tight tracking-[-0.03em] text-ink num lg:text-[30px]">{fmtUsd(price)}</span>
                        {saved >= 0.01 && <s className="text-sm text-ink-3 num">{fmtUsd(cover * sel.rate)}</s>}
                      </div>
                      <p className="truncate text-[13px] text-ink-2 num">
                        for {fmtUsd(cover, 0)} · up to {fmtUsd(back, 0)} back
                      </p>
                    </div>
                    <button
                      onClick={publicKey ? buy : openConnect}
                      disabled={!!busy || !usdcMint}
                      className="min-h-13 shrink-0 rounded-full bg-accent px-7 text-base font-bold text-white transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-accent-ink active:scale-[0.97] disabled:opacity-40"
                    >
                      {publicKey ? "Buy" : "Connect"}
                    </button>
                  </div>
                )}
                {sel.ok && saved >= 0.01 && streak && (
                  <p className="mt-1 text-xs text-good">
                    {Math.round(streak.discount * 100)}% no-claim discount: your last {streak.streak} {streak.streak === 1 ? "cover" : "covers"} ended without a payout.
                  </p>
                )}
                {busy && <p className="mt-1 text-xs text-ink-2">{busy}</p>}
                {err && !busy && <p className="mt-1.5 text-[13px] leading-snug text-bad">{err}</p>}
                {done && (
                  <a className="mt-1 block text-sm font-medium text-good underline" href={explorer("address", done.policy)} target="_blank" rel="noreferrer">
                    You&apos;re covered. See your policy on Solana
                  </a>
                )}
              </div>
              {sel.ok && (
                <p className="hidden px-1 text-sm text-ink-2 lg:block">
                  You get up to {fmtUsd(back, 0)} back in test USDC if {sym} ends below {fmtPrice(floorPx)} on {ends}.
                  {sel.maxCoverUsd !== null && cover > sel.maxCoverUsd && <span className="text-warn"> The most you can protect on this token is {fmtUsd(sel.maxCoverUsd, 0)}.</span>}
                </p>
              )}
              {!(saved >= 0.01) && (
                <p className="hidden px-1 text-xs text-ink-3 lg:block">
                  Each cover that ends without a payout takes {STREAK.perCover * 100}% off your next one, up to {STREAK.max * 100}%.
                </p>
              )}
            </div>
          </div>
          {data.onchain && <OnchainCheck d={data} />}
          {weekdayOnly && (
            <p className="text-xs text-ink-3">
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
        </>
      )}
    </div>
  );
}
