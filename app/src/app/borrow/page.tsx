"use client";
import Dock from "@/components/Dock";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { useConnectSheet, useTxFinished } from "@/components/WalletConnect";
import { labelNextPhoneTx, type TxDone } from "@/lib/deeplinkWallet";
import { PageHead, Pill, Segmented, SlideToConfirm, TokenDot } from "@/components/ui";
import { borrowIxs, repayIxs, sendWith, walletFunds, tokenBalance, fmtUsd, explorer, SignedLoan } from "@/lib/client";
import { LOAN, LoanOutput } from "@/lib/pricing";
import { TEST_TOKENS } from "@/lib/testTokens";

type Preview = {
  token: { symbol: string; name: string; decimals: number; mint: string };
  price: number;
  change24h: number | null;
  image: string;
  collateralUsd: number;
  history: [number, number][];
  grid: LoanOutput[];
  at: string;
  error?: string;
};
type Loan = {
  address: string; loanId: string; borrower: string; mint: string; symbol: string; amount: number; principal: number; fee: number;
  strike: number; start: number; expiry: number; graceEnd: number; status: string;
};
type Ok = Extract<LoanOutput, { ok: true }>;

const clock = () => Date.now();
const day = (sec: number) => new Date(sec * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const tokens = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : 2 });
function fmtPlainPrice(n: number) {
  if (n >= 1) return fmtUsd(n);
  if (!(n > 0)) return "$0";
  const d = Math.min(12, Math.max(2, -Math.floor(Math.log10(n)) + 3));
  return "$" + n.toFixed(d).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

/** Ninety days of prices, with the line below which walking away beats paying back. */
function WalkAwayChart({ history, strike, price }: { history: [number, number][]; strike: number; price: number }) {
  const W = 600;
  const H = 150;
  const pts = history.map((p) => p[1]);
  if (pts.length < 2) return null;
  const lo = Math.min(...pts, strike) * 0.92;
  const hi = Math.max(...pts, price) * 1.03;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const ys = y(strike);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[120px] w-full sm:h-[150px]" aria-hidden>
      <defs>
        <pattern id="walk" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="currentColor" strokeWidth="3" className="text-good" opacity="0.25" />
        </pattern>
      </defs>
      <rect x="0" y={ys} width={W} height={H - ys} fill="url(#walk)" />
      <line x1="0" x2={W} y1={ys} y2={ys} stroke="currentColor" className="text-good" strokeWidth="2" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />
      <path d={line} fill="none" stroke="currentColor" className="text-ink" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export default function Borrow() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { open: openConnect } = useConnectSheet();

  const [sym, setSym] = useState("BONK");
  const tok = TEST_TOKENS.find((t) => t.symbol === sym)!;
  const [amountStr, setAmountStr] = useState("");
  const [ltv, setLtv] = useState<number>(40);
  const [days, setDays] = useState<number>(14);
  const [data, setData] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ sig: string; loan: string } | null>(null);
  const [usdcMint, setUsdcMint] = useState<string | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const [funds, setFunds] = useState<{ sol: number; usdc: number } | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [book, setBook] = useState<{ lent: number; opened: number; repaid: number; defaulted: number } | null>(null);
  const [fauceting, setFauceting] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [rowErr, setRowErr] = useState<Record<string, string>>({});
  const [nowSec, setNowSec] = useState(0);
  const seededSym = useRef<string | null>(null);

  const amount = Number(amountStr.replace(/,/g, "")) || 0;

  // Prices for the picked token, from CoinGecko through the server.
  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const d = (await fetch(`/api/loan?token=${sym}&amount=${amount}`).then((r) => r.json())) as Preview;
        if (!live) return;
        if (d.error) throw new Error(d.error);
        setData(d);
        // Start at about $1,000 of the token on initial load or token switch, never overwriting a user edit.
        if (seededSym.current !== sym && d.price) {
          seededSym.current = sym;
          setAmountStr(String(Math.round(1000 / d.price)));
        }
      } catch (e) {
        if (live) setErr((e as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [sym, amount]);

  const loadWallet = useCallback(async () => {
    const r = await fetch(`/api/loans${publicKey ? `?owner=${publicKey.toBase58()}` : "?owner=11111111111111111111111111111111"}`).then((r) => r.json()).catch(() => null);
    setNowSec(Math.floor(clock() / 1000));
    if (r?.usdcMint) setUsdcMint(r.usdcMint);
    if (r?.book) setBook(r.book);
    if (publicKey && r?.loans) setLoans(r.loans);
    if (!publicKey) {
      setLoans([]);
      setHeld(null);
      setFunds(null);
      return;
    }
    const mint = r?.usdcMint ?? usdcMint;
    const [h, f] = await Promise.all([
      tokenBalance(connection, publicKey, new PublicKey(tok.mint)),
      mint ? walletFunds(connection, publicKey, new PublicKey(mint)).catch(() => null) : Promise.resolve(null),
    ]);
    setHeld(h);
    setFunds(f);
  }, [connection, publicKey, tok.mint, usdcMint]);
  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  const sel = useMemo(() => data?.grid.find((q) => q.ltvPct === ltv && q.days === days), [data, ltv, days]);
  const ok = amount > 0 && sel?.ok ? (sel as Ok) : null;
  const strike = ok && amount ? ok.principal / amount : 0;
  const due = (data ? Math.floor(Date.parse(data.at) / 1000) : 0) + days * 86_400;

  // On an iPhone the wallet brings you back in a new tab; this tab hears how it ended.
  const pending = useRef<string | null>(null);
  const finished = useCallback(
    (d: TxDone) => {
      setBusy(null);
      setActing(null);
      if (d.ok) {
        setErr(null);
        if (pending.current) setDone({ sig: d.signature ?? "", loan: pending.current });
      } else setErr(d.error ?? "It didn't go through.");
      pending.current = null;
      loadWallet();
    },
    [loadWallet],
  );
  useTxFinished(finished);

  async function faucet(token?: string) {
    if (!publicKey) return;
    setFauceting(token ?? "USDC");
    setErr(null);
    try {
      const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58(), token }) }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      await new Promise((ok) => setTimeout(ok, 1500));
      await loadWallet();
      if (token && r.amount) {
        seededSym.current = sym;
        setAmountStr(String(r.amount));
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setFauceting(null);
    }
  }

  async function borrow() {
    if (!publicKey || !ok || !usdcMint) return;
    setBusy("Getting signed terms from fresh CoinGecko prices…");
    setErr(null);
    try {
      const s = (await fetch("/api/loan", {
        method: "POST",
        body: JSON.stringify({ token: sym, amount, ltvPct: ltv, days, borrower: publicKey.toBase58() }),
      }).then((r) => r.json())) as SignedLoan & { error?: string };
      if (s.error) throw new Error(s.error);
      setBusy("Approve in your wallet…");
      pending.current = s.address;
      labelNextPhoneTx(`Your ${sym} loan`);
      const sig = await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), borrowIxs(s, new PublicKey(usdcMint)));
      setDone({ sig, loan: s.address });
      pending.current = null;
      loadWallet();
    } catch (e) {
      setErr((e as Error).message);
      loadWallet();
    } finally {
      setBusy(null);
    }
  }

  async function repay(l: Loan) {
    if (!publicKey || !usdcMint) return;
    setActing(l.address);
    setRowErr((m) => ({ ...m, [l.address]: "" }));
    try {
      labelNextPhoneTx(`Paying back your ${l.symbol} loan`);
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), repayIxs(publicKey, BigInt(l.loanId), new PublicKey(l.mint), new PublicKey(usdcMint)));
      await loadWallet();
    } catch (e) {
      setRowErr((m) => ({ ...m, [l.address]: (e as Error).message }));
    } finally {
      setActing(null);
    }
  }

  async function closeOverdue(l: Loan) {
    setActing(l.address);
    try {
      const r = await fetch("/api/loans", { method: "POST", body: JSON.stringify({ loan: l.address }) }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      await new Promise((ok) => setTimeout(ok, 1500));
      await loadWallet();
    } catch (e) {
      setRowErr((m) => ({ ...m, [l.address]: (e as Error).message }));
    } finally {
      setActing(null);
    }
  }

  const short = publicKey && held !== null && held < amount;
  const noSol = publicKey && funds && funds.sol < 0.003;
  const openLoans = loans.filter((l) => l.status === "Open");

  const action = !publicKey ? (
    <button onClick={openConnect} className="btn-accent w-full">
      Connect a wallet to borrow
    </button>
  ) : done ? (
    <div className="space-y-2 rounded-2xl bg-green/20 p-4">
      <p className="text-[17px] font-bold text-ink">The USDC is in your wallet</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a href="#your-loans" className="font-semibold text-accent underline">
          See your loan
        </a>
        <a className="text-ink-2 underline" href={done.loan ? explorer("address", done.loan) : explorer("tx", done.sig)} target="_blank" rel="noreferrer">
          On Solana
        </a>
        <button onClick={() => setDone(null)} className="text-ink-2 underline">
          Borrow again
        </button>
      </div>
    </div>
  ) : short || noSol ? (
    <div className="space-y-2">
      <p className="text-sm text-ink-2">
        {short ? `You have ${tokens(held ?? 0)} ${sym}.` : "You need a little devnet SOL for the fee."} Test {sym} is free on devnet.
      </p>
      <button onClick={() => faucet(sym)} disabled={!!fauceting} className="btn-accent w-full">
        {fauceting ? "Sending…" : `Get test ${sym}`}
      </button>
    </div>
  ) : ok ? (
    <SlideToConfirm label="Slide to borrow" right={fmtUsd(ok.get)} onConfirm={borrow} disabled={!usdcMint || loading} busy={busy} />
  ) : null;

  return (
    <div className="space-y-4 md:space-y-5">
      <PageHead
        eyebrow="Borrow · devnet"
        title="Borrow USDC. Nothing gets sold."
        lede="Put up a token and get USDC now. If its price crashes, you can keep the USDC and walk away. No one can sell your tokens early."
      />

      {/* Token */}
      <div className="flex flex-wrap gap-2 px-1">
        {TEST_TOKENS.map((t) => (
          <button
            key={t.symbol}
            onClick={() => {
              if (t.symbol === sym) return;
              setSym(t.symbol);
              setAmountStr("");
              setData(null);
              setDone(null);
              setErr(null);
            }}
            aria-pressed={t.symbol === sym}
            className={`min-h-11 rounded-full px-5 text-[15px] font-semibold transition-colors ${t.symbol === sym ? "seg-on" : "bg-sunk text-ink-2 hover:text-ink"}`}
          >
            {t.symbol}
          </button>
        ))}
      </div>

      {err && !data && <div className="rounded-2xl bg-bad/15 px-4 py-3 text-sm text-bad">{err}</div>}
      {!data && !err && <div className="px-1 text-sm text-ink-2">Reading a year of {sym} prices from CoinGecko…</div>}

      {data && (
        <div className={`grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr] lg:items-start transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="min-w-0 space-y-4">
            {/* What you put up */}
            <section className="card space-y-3">
              <div className="flex items-center gap-3">
                <TokenDot src={data.image} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink-2">Put up</p>
                  <p className="truncate text-[15px] font-semibold text-ink num">
                    1 {sym} = {fmtPlainPrice(data.price)}
                    {data.change24h !== null && (
                      <span className={`ml-2 text-sm ${data.change24h >= 0 ? "text-good" : "text-bad"}`}>
                        {data.change24h >= 0 ? "+" : ""}
                        {data.change24h.toFixed(1)}% today
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <label className="flex items-baseline gap-2 rounded-2xl bg-paper px-4 py-3">
                <input
                  aria-label={`How many ${sym} to put up`}
                  inputMode="decimal"
                  enterKeyHint="done"
                  value={amountStr}
                  onChange={(e) => {
                    seededSym.current = sym;
                    setAmountStr(e.target.value.replace(/[^\d.]/g, ""));
                    setDone(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                  className="min-w-0 flex-1 bg-transparent font-display text-[30px] font-extrabold tracking-[-0.03em] text-ink outline-none num"
                />
                <span className="shrink-0 text-[17px] font-bold text-ink-3">{sym}</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto text-sm text-ink-2 num">Worth {fmtUsd(data.collateralUsd, 0)}</span>
                {held !== null && held > 0 &&
                  [25, 50, 100].map((p) => (
                    <button key={p} onClick={() => { seededSym.current = sym; setAmountStr(String(Math.floor((held * p) / 100))); setDone(null); }} className="chip min-h-9 px-3">
                      {p === 100 ? "All" : `${p}%`}
                    </button>
                  ))}
              </div>
              {publicKey && held !== null && (
                <p className="text-[13px] text-ink-3 num">
                  You have {tokens(held)} {sym}.{" "}
                  <button onClick={() => faucet(sym)} disabled={!!fauceting} className="font-semibold text-ink-2 underline">
                    {fauceting === sym ? "Sending…" : `Get test ${sym}`}
                  </button>
                </p>
              )}
            </section>

            {/* How much and how long */}
            <section className="card space-y-4">
              <div className="space-y-2">
                <p className="text-sm font-medium text-ink-2">Borrow this share of its value</p>
                <Segmented wide label="Loan size" options={LOAN.ltvs} value={ltv} onChange={(v) => { setLtv(v); setDone(null); }} render={(v) => `${v}%`} />
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium text-ink-2">Pay it back within</p>
                <Segmented wide label="Loan length" options={LOAN.days} value={days} onChange={(v) => { setDays(v); setDone(null); }} render={(v) => `${v} days`} />
              </div>
              {ok && amount > 0 && (
                <div className="space-y-1.5">
                  <WalkAwayChart history={data.history} strike={strike} price={data.price} />
                  <p className="text-[13px] leading-snug text-ink-2">
                    Last 90 days of {sym}. Below the green line ({fmtPlainPrice(strike)}), your tokens are worth less than the loan, so you can keep the USDC instead.
                  </p>
                </div>
              )}
            </section>
          </div>

          {/* The deal */}
          <section className="dark-panel space-y-4 rounded-[28px] p-5 md:p-6 lg:sticky lg:top-24">
            {ok ? (
              <>
                <div>
                  <p className="text-sm font-medium text-ink-2">You get now</p>
                  <div className="big text-[56px] text-accent md:text-[72px]">{fmtUsd(ok.get, 0)}</div>
                </div>
                <ul className="space-y-2.5 text-[15px] leading-snug text-ink-2">
                  <li>
                    Pay back <span className="font-semibold text-ink num">{fmtUsd(ok.principal)}</span> by <span className="font-semibold text-ink">{day(due)}</span> to get your{" "}
                    {tokens(amount)} {sym} back. You have one extra day after that.
                  </li>
                  <li>
                    The fee is <span className="font-semibold text-ink num">{fmtUsd(ok.fee)}</span>, taken from the loan up front. There&apos;s no interest on top.
                  </li>
                  <li>
                    If {sym} falls below <span className="font-semibold text-ink num">{fmtPlainPrice(strike)}</span>, don&apos;t pay back: keep the USDC and the vault keeps the tokens.
                  </li>
                </ul>
                <p className="text-[13px] text-ink-3 num">
                  Estimated {Math.round(ok.pAny * 100)}% chance {sym} ends that low in {days} days, modeled from CoinGecko history.
                </p>
                <div className="hidden lg:block">{action}</div>
              </>
            ) : amount <= 0 ? (
              <p className="text-[15px] text-ink-2">Type how many {sym} to put up.</p>
            ) : sel && !sel.ok ? (
              <p className="text-[15px] leading-snug text-ink-2">{sel.reason}</p>
            ) : (
              <p className="text-[15px] text-ink-2">Type how many {sym} to put up.</p>
            )}
            {busy && <p className="hidden text-sm text-ink-2 lg:block">{busy}</p>}
            {err && !busy && <p className="hidden text-sm text-bad lg:block">{err}</p>}
          </section>
        </div>
      )}

      {/* Your loans */}
      <section id="your-loans" className="space-y-3 pt-2">
        <div className="flex items-baseline justify-between gap-3 px-1">
          <h2 className="font-display text-[22px] font-extrabold tracking-[-0.03em] text-ink">Your loans</h2>
          {book && (
            <span className="text-[13px] text-ink-3 num">
              Vault has {fmtUsd(book.lent, 0)} lent out · {book.repaid} paid back · {book.defaulted} kept
            </span>
          )}
        </div>
        {!publicKey ? (
          <p className="px-1 text-sm text-ink-2">Connect a wallet to see your loans.</p>
        ) : loans.length === 0 ? (
          <p className="px-1 text-sm text-ink-2">No loans yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {loans.map((l) => {
              const late = l.status === "Open" && nowSec > l.expiry;
              const over = l.status === "Open" && nowSec > l.graceEnd;
              const needUsdc = funds ? Math.max(0, l.principal - funds.usdc) : 0;
              return (
                <article key={l.address} className="card min-w-0 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[15px] font-semibold text-ink">
                      {tokens(l.amount)} {l.symbol}
                    </span>
                    <Pill tone={l.status === "Repaid" ? "good" : l.status === "Open" ? (late ? "bad" : "accent") : "plain"}>
                      {l.status === "Open" ? (over ? "Past due" : late ? "Last day to pay" : "Open") : l.status === "Repaid" ? "Paid back" : "You kept the USDC"}
                    </Pill>
                  </div>
                  <div>
                    <p className="text-sm text-ink-2">{l.status === "Open" ? "To pay back" : "Loan"}</p>
                    <div className="big text-[40px] text-ink">{fmtUsd(l.principal)}</div>
                  </div>
                  <p className="text-[13px] text-ink-2 num">
                    {l.status === "Open"
                      ? over
                        ? `It was due ${day(l.expiry)}. The vault keeps the ${l.symbol}.`
                        : `Due ${day(l.expiry)}, or by ${day(l.graceEnd)} at the latest. Walk away if ${l.symbol} is under ${fmtPlainPrice(l.strike)}.`
                      : `Borrowed ${day(l.start)}. Fee ${fmtUsd(l.fee)}.`}
                  </p>
                  {l.status === "Open" && !over && (
                    needUsdc > 0 ? (
                      <button onClick={() => faucet()} disabled={!!fauceting} className="btn-quiet w-full">
                        {fauceting === "USDC" ? "Sending…" : `Get test USDC to pay back`}
                      </button>
                    ) : (
                      <button onClick={() => repay(l)} disabled={acting === l.address} className="btn-accent w-full">
                        {acting === l.address ? "Approve in your wallet…" : `Pay back ${fmtUsd(l.principal)}`}
                      </button>
                    )
                  )}
                  {over && (
                    <button onClick={() => closeOverdue(l)} disabled={acting === l.address} className="btn-quiet w-full">
                      {acting === l.address ? "Closing…" : "Close the loan"}
                    </button>
                  )}
                  {rowErr[l.address] && <p className="text-sm text-bad">{rowErr[l.address]}</p>}
                  <a href={explorer("address", l.address)} target="_blank" rel="noreferrer" className="text-[13px] text-ink-3 underline">
                    On Solana
                  </a>
                </article>
              );
            })}
          </div>
        )}
        {openLoans.length > 0 && <p className="px-1 text-[13px] text-ink-3">Only you can pay back your loan. Anyone can close it once it&apos;s past due.</p>}
        <p className="px-1 text-[13px] text-ink-3">
          Test tokens on devnet copy real coins and have no value. <Link href="/vault" className="underline">The vault</Link> lends the USDC.
        </p>
      </section>

      {/* Phone: the deal and the slide stay on screen. */}
      {data && (
        <Dock>
            {ok ? (
              <p className="truncate px-3 pt-1 text-[13px] text-ink-2 num">
                Get <span className="font-bold text-accent">{fmtUsd(ok.get, 0)}</span> now · pay back {fmtUsd(ok.principal, 0)} by {day(due)}
              </p>
            ) : (
              <p className="px-3 pt-1 text-[13px] leading-snug text-ink-2">{amount > 0 && sel && !sel.ok ? sel.reason : `Type how many ${sym} to put up.`}</p>
            )}
            {(ok || !publicKey) && action}
            {busy && <p className="truncate px-3 pb-1 text-xs text-ink-2">{busy}</p>}
            {err && !busy && <p className="px-3 pb-1 text-xs leading-snug text-bad">{err}</p>}
        </Dock>
      )}
    </div>
  );
}
