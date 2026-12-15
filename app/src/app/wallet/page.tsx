"use client";
// Whole-wallet cover: every token in a wallet, one floor, one approval. Each token is priced on its
// own CoinGecko history; then the past year is replayed on all of them together, because tokens
// fall together and a wallet's worst week is worse than any one token's.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction } from "@solana/web3.js";
import { labelNextPhoneTx, type TxDone } from "@/lib/deeplinkWallet";
import { buildChecked, buyIxs, sendSigned, sendWith, walletFunds, fmtUsd, pct, short, explorer, type SignedQuote } from "@/lib/client";
import { walletHoldings, fmtAmount, type Holding } from "@/lib/holdings";
import { useConnectSheet, useTxFinished } from "@/components/WalletConnect";
import { PageHead, Segmented, Stat, Pill, TokenDot } from "@/components/ui";
import Attribution from "@/components/Attribution";

const LENGTHS = [1, 3, 7, 14, 30] as const;
const FLOORS = [10, 15, 20, 25, 30] as const;
const MAX_ROWS = 10;
const STABLES = /^(USDC|USDT|PYUSD|USDS|USDE|DAI|FDUSD|USDG|EURC)$/i;
// A spread of well-known Solana tokens, for anyone without a mainnet wallet to hand.
const SAMPLE: { id: string; symbol: string; usd: number }[] = [
  { id: "bonk", symbol: "BONK", usd: 400 },
  { id: "dogwifcoin", symbol: "WIF", usd: 300 },
  { id: "jupiter-exchange-solana", symbol: "JUP", usd: 300 },
  { id: "popcat", symbol: "POPCAT", usd: 200 },
];

type GridQ = { tenor: number; floorPct: number; ok: boolean; reason?: string; rate: number; pAny: number; maxCoverUsd: number | null; limitDrop: number; floorDrop: number };
type TokenData = {
  error?: string;
  coin: { id: string; symbol: string; name: string; image?: string; price: number; mint?: string | null };
  grid: GridQ[];
  young: { ageDays: number } | null;
  refusal: string | null;
};
type Row = {
  id: string;
  symbol: string;
  image?: string;
  amount?: number;
  usd: number;
  on: boolean;
  cover: number;
  edited: boolean;
  data?: TokenData;
  err?: string;
  result?: { sig?: string; error?: string };
};
type Basket = {
  error?: string;
  windows: number;
  pAnyJoint: number;
  pAnyIndependent: number;
  pTwoOrMore: number;
  meanPayout: number;
  worst: { start: number; total: number; paid: { symbol: string; usd: number }[] };
};

const roundCover = (n: number) => Math.max(1, Math.min(100_000, n >= 20 ? Math.floor(n / 10) * 10 : Math.floor(n)));
const stretch = (d: number) => (d === 1 ? "days" : d === 7 ? "weeks" : `${d}-day stretches`);
const one = (d: number) => (d === 1 ? "day" : d === 7 ? "week" : `${d}-day stretch`);

function pick(r: Row, tenor: number, floorPct: number): { q: GridQ | null; why: string | null } {
  if (!r.data) return { q: null, why: null };
  if (r.data.refusal) return { q: null, why: r.data.refusal };
  if (!r.data.coin.mint) return { q: null, why: "It has no Solana address on CoinGecko." };
  const q = r.data.grid.find((g) => g.tenor === tenor && g.floorPct === floorPct) ?? null;
  if (!q) return { q: null, why: r.data.young ? "Tokens this new get 1-day or 7-day cover only." : "Not offered at this length." };
  if (!q.ok)
    return {
      q,
      why: /bet, not insurance/.test(q.reason ?? "")
        ? "A drop that small happens too often to insure."
        : /full limit/.test(q.reason ?? "")
          ? "A crash that deep is too likely for the vault."
          : q.reason ?? "Not offered.",
    };
  return { q, why: null };
}

export default function WalletPage() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, signAllTransactions } = useWallet();
  const { open: openConnect } = useConnectSheet();
  const [source, setSource] = useState<{ kind: "wallet" | "address" | "sample"; label: string } | null>(null);
  const [addr, setAddr] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tenor, setTenor] = useState<number>(7);
  const [floorPct, setFloorPct] = useState<number>(20);
  const [basket, setBasket] = useState<Basket | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [vault, setVault] = useState<{ usdcMint: string; free: number } | null>(null);
  const [funds, setFunds] = useState<{ sol: number; usdc: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    fetch("/api/vault")
      .then((r) => r.json())
      .then((v) => v.usdcMint && setVault({ usdcMint: v.usdcMint, free: Math.max(0, (v.nav * v.maxUtilBps) / 10_000 - v.reserved) }))
      .catch(() => undefined);
  }, []);

  const mint = vault?.usdcMint;
  useTxFinished(
    useCallback((d: TxDone) => {
      setBusy(null);
      if (!d.ok) setErr(d.error ?? "It didn't go through.");
    }, []),
  );
  const loadFunds = useCallback(async () => {
    if (!publicKey || !mint) return;
    setFunds(await walletFunds(connection, publicKey, new PublicKey(mint)).catch(() => null));
  }, [publicKey, mint, connection]);
  useEffect(() => {
    loadFunds();
  }, [loadFunds]);

  // Price every token on its own: a few at a time, each row filling in as its quote arrives.
  const priceRows = useCallback(async (start: Row[]) => {
    setRows(start);
    const queue = start.map((r) => r.id);
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          const d = (await fetch(`/api/token?q=${encodeURIComponent(id)}`).then((r) => r.json())) as TokenData;
          setRows((rs) =>
            rs.map((r) =>
              r.id !== id
                ? r
                : d.error
                  ? { ...r, err: d.error, on: false }
                  : { ...r, data: d, symbol: d.coin.symbol.toUpperCase(), image: d.coin.image ?? r.image },
            ),
          );
        } catch {
          setRows((rs) => rs.map((r) => (r.id === id ? { ...r, err: "Couldn't price it just now.", on: false } : r)));
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }, []);

  const fromHoldings = useCallback(
    async (owner: PublicKey, kind: "wallet" | "address") => {
      setErr(null);
      setBasket(null);
      setLoading("Reading the wallet on Solana…");
      try {
        const h: Holding[] = await walletHoldings(owner);
        const keep = h.filter((x) => x.usd >= 1 && !STABLES.test(x.symbol)).slice(0, MAX_ROWS);
        setSource({ kind, label: kind === "wallet" ? `Your wallet ${short(owner.toBase58())}` : short(owner.toBase58()) });
        if (!keep.length) {
          setRows([]);
          setErr("This wallet holds no tokens worth covering on Solana mainnet. Try the sample wallet.");
          return;
        }
        setLoading(null);
        await priceRows(
          keep.map((x) => ({ id: x.id, symbol: x.symbol.toUpperCase(), image: x.image, amount: x.amount, usd: x.usd, on: true, cover: roundCover(x.usd), edited: false })),
        );
      } catch (e) {
        setErr((e as Error).message || "Couldn't read that wallet.");
      } finally {
        setLoading(null);
      }
    },
    [priceRows],
  );

  const sample = useCallback(() => {
    setErr(null);
    setBasket(null);
    setSource({ kind: "sample", label: "Sample wallet" });
    priceRows(SAMPLE.map((s) => ({ id: s.id, symbol: s.symbol, usd: s.usd, on: true, cover: s.usd, edited: false })));
  }, [priceRows]);

  // Start from the connected wallet, or the sample when none is connected.
  useEffect(() => {
    const key = publicKey?.toBase58() ?? "sample";
    if (loadedFor.current === key || (loadedFor.current && loadedFor.current !== "sample" && !publicKey)) return;
    if (loadedFor.current && source?.kind === "address") return;
    loadedFor.current = key;
    if (publicKey) fromHoldings(publicKey, "wallet");
    else sample();
  }, [publicKey, fromHoldings, sample, source?.kind]);

  function paste() {
    const a = addr.trim();
    let pk: PublicKey;
    try {
      pk = new PublicKey(a);
    } catch {
      return setErr("That isn't a Solana address.");
    }
    fromHoldings(pk, "address");
  }

  const view = useMemo(
    () =>
      rows.map((r) => {
        const { q, why } = pick(r, tenor, floorPct);
        const cap = q?.maxCoverUsd ?? null;
        const cover = r.edited ? r.cover : roundCover(Math.min(r.usd, cap ?? r.usd));
        const capped = cap !== null && cover > cap;
        const ok = !!q?.ok && !why && !capped;
        return { r, q, why: capped ? `Capped at ${fmtUsd(Math.floor(cap!), 0)} by its trading volume.` : why, cover, ok, premium: ok ? cover * q!.rate : 0 };
      }),
    [rows, tenor, floorPct],
  );
  const chosen = view.filter((v) => v.ok && v.r.on && v.cover >= 1 && !v.r.result?.sig);
  const hasEmptyCover = view.some((v) => v.ok && v.r.on && v.cover < 1 && !v.r.result?.sig);
  const totalCover = chosen.reduce((t, v) => t + v.cover, 0);
  const totalPremium = chosen.reduce((t, v) => t + v.premium, 0);
  const maxPayout = chosen.reduce((t, v) => t + v.cover * (v.q!.limitDrop - v.q!.floorDrop), 0);
  const pricing = rows.some((r) => !r.data && !r.err);
  const overVault = vault !== null && maxPayout > vault.free;

  // Replay the past year on the whole wallet, whenever what's chosen settles.
  const replayKey = pricing ? "" : JSON.stringify([tenor, floorPct, chosen.map((v) => [v.r.id, v.cover])]);
  useEffect(() => {
    if (!replayKey || chosen.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      setReplaying(true);
      try {
        const b = (await fetch("/api/basket", {
          method: "POST",
          body: JSON.stringify({ tenor, floorPct, items: chosen.map((v) => ({ q: v.r.id, cover: v.cover })) }),
        }).then((r) => r.json())) as Basket;
        if (live) setBasket(b.error ? null : b);
      } catch {
        if (live) setBasket(null);
      } finally {
        if (live) setReplaying(false);
      }
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // chosen is read through replayKey, which names everything it depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayKey]);

  function setRow(id: string, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  async function getTestFunds() {
    if (!publicKey) return;
    setBusy("Sending test USDC…");
    try {
      const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58() }) }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      await loadFunds();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function protectAll() {
    if (!publicKey) return openConnect();
    if (!mint || !chosen.length) return;
    setErr(null);
    if (funds && funds.usdc < totalPremium) return setErr(`This wallet has ${fmtUsd(funds.usdc)} of test USDC and the cover costs ${fmtUsd(totalPremium)}.`);
    const list = chosen;
    try {
      setBusy(`Getting ${list.length} signed quotes from fresh CoinGecko prices…`);
      const quotes = await Promise.all(
        list.map((v) =>
          fetch("/api/quote", {
            method: "POST",
            body: JSON.stringify({ coin: v.r.id, tenor, floorPct, coverUsd: v.cover, buyer: publicKey.toBase58() }),
          })
            .then((r) => r.json() as Promise<SignedQuote & { error?: string }>)
            .catch(() => ({ error: "Couldn't get a quote." }) as SignedQuote & { error?: string }),
        ),
      );
      const usdc = new PublicKey(mint);
      const built = await buildChecked(
        connection,
        publicKey,
        quotes.map((q) => (q.error ? [] : buyIxs(q, usdc))),
      );
      const ready: { id: string; tx: Transaction }[] = [];
      list.forEach((v, i) => {
        const why = quotes[i].error ?? built[i].error;
        if (why || !built[i].tx) setRow(v.r.id, { result: { error: why ?? "Solana would reject it." } });
        else ready.push({ id: v.r.id, tx: built[i].tx! });
      });
      if (!ready.length) throw new Error("None of these could be bought just now. The reasons are on each token.");
      setBusy(`Approve ${ready.length === 1 ? "the purchase" : `all ${ready.length} in one go`} in your wallet…`);
      labelNextPhoneTx(ready.length === 1 ? "Your cover" : `Cover on ${ready.length} tokens`);
      if (signAllTransactions && ready.length > 1) {
        const signed = await signAllTransactions(ready.map((x) => x.tx));
        setBusy("Sending them to Solana…");
        const sent = await sendSigned(connection, signed);
        sent.forEach((s, i) => setRow(ready[i].id, { result: s.sig ? { sig: s.sig } : { error: s.error ?? "It didn't go through." } }));
      } else {
        for (const x of ready) {
          const ixs = x.tx.instructions.slice(1);
          try {
            const sig = await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), ixs);
            setRow(x.id, { result: { sig } });
          } catch (e) {
            setRow(x.id, { result: { error: (e as Error).message } });
          }
        }
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
      loadFunds();
    }
  }

  const covered = rows.filter((r) => r.result?.sig).length;

  return (
    <div className="space-y-8 pb-16">
      <PageHead
        eyebrow="Whole-wallet cover"
        title="Put a floor under your whole wallet"
        lede="Pick one length and one floor. Each token is priced on its own CoinGecko history, then the past year is replayed on all of them together, because tokens tend to fall on the same days."
      />

      <section className="space-y-3 card">
        <div className="flex flex-wrap items-center gap-2">
          {publicKey ? (
            <button onClick={() => fromHoldings(publicKey, "wallet")} className={source?.kind === "wallet" ? "btn-accent" : "btn-quiet"}>
              Your wallet {short(publicKey.toBase58())}
            </button>
          ) : (
            <button onClick={() => openConnect()} className="btn-quiet">
              Connect a wallet
            </button>
          )}
          <button onClick={sample} className={source?.kind === "sample" ? "btn-accent" : "btn-quiet"}>
            Sample wallet
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            paste();
          }}
          className="flex gap-2"
        >
          <input
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            placeholder="Or paste any Solana wallet address"
            spellCheck={false}
            autoCapitalize="off"
            className="min-h-11 min-w-0 flex-1 rounded-xl bg-paper px-3 text-sm text-ink outline-none ring-accent/40 focus:ring-2"
          />
          <button type="submit" className="btn-quiet" disabled={!addr.trim()}>
            Look
          </button>
        </form>
        <p className="text-xs text-ink-3">Balances are read from Solana mainnet. Cover is bought on devnet with test USDC.</p>
      </section>

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Segmented
            wide
            label="How long"
            options={LENGTHS}
            value={tenor as (typeof LENGTHS)[number]}
            onChange={setTenor}
            render={(d) => (
              <>
                <span className="sm:hidden">{d}d</span>
                <span className="hidden sm:inline">{d === 1 ? "1 day" : `${d} days`}</span>
              </>
            )}
          />
          <Segmented wide label="Floor" options={FLOORS} value={floorPct as (typeof FLOORS)[number]} onChange={setFloorPct} render={(f) => `−${f}%`} />
        </div>
        <p className="text-sm text-ink-2">
          If a token ends {tenor === 1 ? "the day" : `the ${tenor} days`} more than {floorPct}% below today&apos;s price, you&apos;re paid the drop past the floor, in USDC.
        </p>

        {loading && <p className="text-sm text-ink-2">{loading}</p>}
        {err && <p className="text-sm text-bad">{err}</p>}

        <ul className="divide-y divide-sunk overflow-hidden card p-0 md:p-0">
          {view.map(({ r, q, why, cover, ok, premium }) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3 md:flex-nowrap">
              <input
                type="checkbox"
                checked={r.on && ok}
                disabled={!ok || !!r.result?.sig}
                onChange={(e) => setRow(r.id, { on: e.target.checked })}
                aria-label={`Include ${r.symbol}`}
                className="h-5 w-5 shrink-0 accent-accent"
              />
              <TokenDot src={r.image} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-ink">{r.symbol}</div>
                <div className="text-xs text-ink-3 num">
                  {r.amount !== undefined ? `${fmtAmount(r.amount)} · ` : ""}
                  {fmtUsd(r.usd, 0)} held
                </div>
              </div>
              <div className="flex items-center gap-3">
                {r.result?.sig ? (
                  <a href={explorer("tx", r.result.sig)} target="_blank" rel="noreferrer">
                    <Pill tone="good">Covered</Pill>
                  </a>
                ) : r.err ? (
                  <span className="max-w-[16rem] text-right text-xs text-ink-2">{r.err}</span>
                ) : !r.data ? (
                  <span className="text-xs text-ink-3">Pricing…</span>
                ) : !q?.ok || why ? (
                  <span className="max-w-[16rem] text-right text-xs text-ink-2">{why}</span>
                ) : (
                  <>
                    <label className="flex items-center rounded-xl bg-paper px-2">
                      <span className="text-sm text-ink-3">$</span>
                      <input
                        inputMode="numeric"
                        value={cover ? cover.toLocaleString("en-US") : ""}
                        placeholder="0"
                        onChange={(e) => {
                          const n = Number(e.target.value.replace(/[^0-9]/g, ""));
                          setRow(r.id, { cover: Math.min(100_000, n), edited: true });
                        }}
                        aria-label={`${r.symbol} cover in dollars`}
                        className="min-h-10 w-20 bg-transparent px-1 text-right text-sm font-semibold text-ink num outline-none placeholder:text-ink-3"
                      />
                    </label>
                    <div className="w-20 text-right">
                      <div className="text-sm font-semibold text-ink num">{fmtUsd(premium)}</div>
                      <div className="text-[11px] text-ink-3 num">{pct(q.rate)}</div>
                    </div>
                  </>
                )}
              </div>
              {ok && r.on && cover < 1 && !r.result?.sig && (
                <p className="w-full text-xs text-warn md:pl-20">Enter at least $1, or uncheck {r.symbol} to skip it.</p>
              )}
              {r.result?.error && <p className="w-full text-xs text-bad md:pl-20">{r.result.error}</p>}
            </li>
          ))}
          {!rows.length && !loading && <li className="px-4 py-6 text-sm text-ink-2">Pick a wallet above.</li>}
        </ul>
      </section>

      <section className="space-y-4 card">
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Covered" value={fmtUsd(totalCover, 0)} sub={`${chosen.length} token${chosen.length === 1 ? "" : "s"}`} />
          <Stat label="You pay" value={fmtUsd(totalPremium)} sub={totalCover ? `${pct(totalPremium / totalCover)} of the cover` : undefined} />
          <Stat label="Most it can pay" value={fmtUsd(maxPayout, 0)} />
        </div>

        <div className="space-y-2 rounded-2xl bg-paper p-4 text-sm">
          <p className="font-semibold text-ink">The past year, replayed on this wallet</p>
          {chosen.length < 2 ? (
            <p className="text-ink-2">Choose two or more tokens to see how they fall together.</p>
          ) : pricing || (replaying && !basket) ? (
            <p className="text-ink-2">Replaying every {one(tenor)} of the past year on CoinGecko prices…</p>
          ) : basket ? (
            <ul className={`space-y-1.5 text-ink-2 ${replaying ? "opacity-60" : ""}`}>
              <li>
                At least one token paid in <span className="font-semibold text-ink num">{pct(basket.pAnyJoint, 0)}</span> of {stretch(tenor)}. If they moved
                on their own it would be <span className="num">{pct(basket.pAnyIndependent, 0)}</span>.
              </li>
              <li>
                They fall together: two or more paid at once in <span className="font-semibold text-ink num">{pct(basket.pTwoOrMore, 0)}</span> of {stretch(tenor)}.
              </li>
              <li>
                Worst {one(tenor)}, starting {new Date(basket.worst.start).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}:{" "}
                {basket.worst.paid.length} of {chosen.length} paid, <span className="font-semibold text-ink num">{fmtUsd(basket.worst.total, 0)}</span> in all
                {basket.worst.paid.length ? ` (${basket.worst.paid.map((p) => p.symbol).join(", ")})` : ""}.
              </li>
              <li>
                On average it paid <span className="num">{fmtUsd(basket.meanPayout)}</span> a {one(tenor)}, against the <span className="num">{fmtUsd(totalPremium)}</span> you
                pay. The rest covers the vault&apos;s risk.
              </li>
            </ul>
          ) : (
            <p className="text-ink-2">Not enough shared price history to replay this wallet.</p>
          )}
        </div>

        {overVault && (
          <p className="text-sm text-warn">
            The vault can take on {fmtUsd(vault!.free, 0)} more in payouts right now. Lower some covers or{" "}
            <Link href="/vault" className="underline underline-offset-2">add to the vault</Link>.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button onClick={protectAll} disabled={!!busy || pricing || hasEmptyCover || (!!publicKey && (!chosen.length || overVault))} className="btn-accent">
            {!publicKey ? "Connect a wallet to buy" : hasEmptyCover ? "Enter a cover amount" : chosen.length ? `Protect all ${chosen.length} for ${fmtUsd(totalPremium)}` : "Nothing to protect"}
          </button>
          {publicKey && funds && (
            <span className="text-sm text-ink-2 num">
              {fmtUsd(funds.usdc)} test USDC
              {funds.usdc < totalPremium && (
                <>
                  {" · "}
                  <button onClick={getTestFunds} disabled={!!busy} className="font-semibold text-accent disabled:opacity-50">
                    Get test USDC
                  </button>
                </>
              )}
            </span>
          )}
        </div>
        {busy && <p className="text-sm text-ink-2">{busy}</p>}
        {covered > 0 && !busy && (
          <p className="text-sm text-good">
            {covered} {covered === 1 ? "cover is" : "covers are"} live. <Link href="/policies" className="underline underline-offset-2">See them in Covers</Link>.
          </p>
        )}
        <p className="text-xs text-ink-3">One approval signs every cover. Each one is still its own cover, settled on its own token&apos;s price.</p>
      </section>

      <Attribution />
    </div>
  );
}
