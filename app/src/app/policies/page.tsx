"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { fmtPrice, fmtUsd, short, explorer, pct, sellBackIxs, sendWith, blinkLink, xPostLink, tokenizeIxs, sendCoverIxs, listIxs, buyListedIxs, cancelListIxs, stopPlanIxs, type SignedSale } from "@/lib/client";
import { labelNextPhoneTx } from "@/lib/deeplinkWallet";
import { PageHead, Pill, Segmented } from "@/components/ui";
import { useConnectSheet, useTxFinished } from "@/components/WalletConnect";

type P = {
  address: string; owner: string; mint: string; cover: number; premium: number; maxPayout: number; s0: number;
  floor: number; limit: number; start: number; expiry: number; status: string; settlePrice: number; payout: number;
  /** Made into a token: whoever holds it (owner) owns the cover. */
  tokenized?: boolean;
  listing?: { price: number; seller: string; listedAt: number } | null;
};

type View = "All" | "Mine" | "For sale";

type PlanRow = {
  address: string; mint: string; cover: number; floorPct: number; tenorDays: number; maxPremium: number;
  budget: number; spent: number; left: number; periods: number; currentExpiry: number; status: string;
};

type Offer = {
  address: string;
  sale: SignedSale;
  offer: number;
  value: number;
  premium: number;
  spot: number;
  s0: number;
  capped: boolean;
  symbol: string;
  at: number;
};

// Read in event handlers only (the offer's age), never while rendering.
const clock = () => Date.now();

function left(expiry: number, now: number) {
  const s = expiry - now / 1000;
  if (s <= 0) return "expired";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`;
}

export default function Policies() {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const { open: openConnect } = useConnectSheet();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [usdcMint, setUsdcMint] = useState<string | null>(null);
  const [all, setAll] = useState<P[]>([]);
  // Until the first list arrives, show dots instead of a 0 that looks real.
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<View>("All");
  // The open send or sell form, if any, and what's typed in it.
  const [panel, setPanel] = useState<{ address: string; kind: "send" | "list" } | null>(null);
  const [field, setField] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const requestedMints = useRef<Set<string>>(new Set());
  const [now, setNow] = useState(0);
  const [full, setFull] = useState(false);
  const [sharing, setSharing] = useState<P | null>(null);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const loadPlans = useCallback(async () => {
    if (!publicKey) return setPlans([]);
    const r = await fetch(`/api/plans?owner=${publicKey.toBase58()}`).then((r) => r.json()).catch(() => null);
    if (r?.plans) setPlans(r.plans);
  }, [publicKey]);
  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  const load = useCallback(async (fresh = false): Promise<boolean> => {
    const v = await fetch(fresh ? "/api/vault?fresh=1" : "/api/vault", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!v?.policies) return false;
    setAll(v.policies);
    setLoaded(true);
    if (v.usdcMint) setUsdcMint(v.usdcMint);
    setNow(Date.now());
    return true;
  }, []);
  useEffect(() => {
    let stop = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // A slow phone network can fail the first try: try again after 3 seconds, not 30.
    const first = async (n: number) => {
      if (stop || (await load()) || n >= 5) return;
      retry = setTimeout(() => first(n + 1), 3_000);
    };
    first(0);
    const t = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(t);
      if (retry) clearTimeout(retry);
    };
  }, [load]);
  useEffect(() => {
    const missing = [...new Set([...all.map((p) => p.mint), ...plans.map((pl) => pl.mint)])].filter((m) => !requestedMints.current.has(m));
    if (!missing.length) return;
    for (const m of missing) requestedMints.current.add(m);
    for (let i = 0; i < missing.length; i += 20) {
      const chunk = missing.slice(i, i + 20);
      fetch(`/api/names?mints=${chunk.join(",")}`)
        .then((r) => r.json())
        .then((n) => setNames((x) => ({ ...x, ...n })))
        .catch(() => undefined);
    }
  }, [all, plans]);

  useTxFinished(
    useCallback(
      (d) => {
        setBusy(null);
        setOffer(null);
        setMsg(d.ok ? `${d.label ?? "It"} went through.` : d.error ?? "It didn't go through.");
        load(true);
        loadPlans();
      },
      [load, loadPlans],
    ),
  );

  async function settle(p: P) {
    setBusy(p.address);
    setMsg(null);
    const r = await fetch("/api/settle", { method: "POST", body: JSON.stringify({ policy: p.address }) }).then((r) => r.json());
    setBusy(null);
    if (r.error) return setMsg(r.error);
    setMsg(`Settled at ${fmtPrice(r.settlePrice)}, the average of ${r.points} CoinGecko prices before expiry (floor ${fmtPrice(r.floor)}).`);
    load(true);
  }

  async function stopPlan(pl: PlanRow) {
    if (!publicKey || !usdcMint) return;
    setBusy(pl.address);
    setMsg(null);
    try {
      labelNextPhoneTx("Stopping auto-renew");
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), stopPlanIxs(publicKey, new PublicKey(pl.address), new PublicKey(usdcMint)));
      setMsg(`Stopped. ${fmtUsd(pl.left)} came back to your wallet, and the cover that's running keeps going.`);
      loadPlans();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // Selling back: ask the oracle for a signed price from CoinGecko's price now, show it, and
  // only send when the owner taps Sell. The signed price lasts 90 seconds.
  async function askOffer(p: P) {
    setBusy(p.address);
    setMsg(null);
    setOffer(null);
    try {
      const r = await fetch("/api/sellback", { method: "POST", body: JSON.stringify({ policy: p.address }) }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      setOffer({ ...r, address: p.address, at: clock() });
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function sell(o: Offer) {
    if (!publicKey || !usdcMint) return;
    if (clock() - o.at > 75_000) {
      const p = all.find((x) => x.address === o.address);
      if (p) return askOffer(p);
    }
    setBusy(o.address);
    setMsg(null);
    try {
      labelNextPhoneTx(`Selling your ${o.symbol} cover back`);
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), sellBackIxs(o.sale, new PublicKey(usdcMint)));
      setOffer(null);
      setMsg(`Sold back for ${fmtUsd(o.offer)}. It's in your wallet as test USDC.`);
      load(true);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // Send one wallet action for a cover and report it in plain words.
  async function run(p: P, label: string, ixs: TransactionInstruction[], done: string) {
    if (!publicKey) return;
    setBusy(p.address);
    setMsg(null);
    try {
      labelNextPhoneTx(label);
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), ixs);
      setPanel(null);
      setField("");
      setMsg(done);
      load(true);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function submitPanel(p: P) {
    if (!publicKey || !panel) return;
    const policy = new PublicKey(p.address);
    if (panel.kind === "send") {
      let to: PublicKey;
      try {
        to = new PublicKey(field.trim());
      } catch {
        return setMsg("That isn't a Solana wallet address.");
      }
      if (to.equals(publicKey)) return setMsg("That's your own wallet.");
      return run(p, "Sending your cover", sendCoverIxs(publicKey, to, policy), `Sent. ${short(to.toBase58())} now owns this cover and gets any payout.`);
    }
    const price = Number(field);
    if (!(price > 0)) return setMsg("Enter a price above $0.");
    if (price > p.maxPayout) return setMsg(`This cover can pay at most ${fmtUsd(p.maxPayout)}, so ask for less than that.`);
    run(p, "Putting your cover on sale", listIxs(publicKey, policy, price), `Your cover is on sale for ${fmtUsd(price)}. Anyone can buy it from the For sale list, and the USDC comes to you.`);
  }

  function buyListed(p: P) {
    if (!publicKey || !usdcMint || !p.listing) return;
    run(
      p,
      "Buying a cover",
      buyListedIxs(publicKey, { seller: p.listing.seller, policy: p.address, price: p.listing.price }, new PublicKey(usdcMint)),
      `It's yours for ${fmtUsd(p.listing.price)}. You hold the cover token, so any payout comes to you.`,
    );
  }

  const me = publicKey?.toBase58();
  const list = view === "Mine" && me ? all.filter((p) => p.owner === me) : view === "For sale" ? all.filter((p) => p.listing && p.status === "Open") : all;
  const ended = (p: P) => p.status !== "Open";
  const days = (p: P) => {
    const s = p.expiry - p.start;
    return s >= 86_400 ? `${Math.round(s / 86_400)} days` : `${Math.max(1, Math.round(s / 3600))} hours`;
  };
  const action = (p: P) =>
    p.status === "Open" && now > 0 && p.expiry * 1000 <= now ? (
      <button onClick={() => settle(p)} disabled={busy === p.address} className="btn-accent min-h-11 w-full">
        {busy === p.address ? "Settling…" : "Settle now"}
      </button>
    ) : p.status === "Open" && offer?.address === p.address ? (
      <div className="flex gap-2">
        <button onClick={() => setOffer(null)} className="btn-quiet min-h-11 flex-1">
          Keep it
        </button>
        <button onClick={() => sell(offer)} disabled={busy === p.address} className="btn-accent min-h-11 flex-1">
          {busy === p.address ? "Selling…" : `Sell for ${fmtUsd(offer.offer)}`}
        </button>
      </div>
    ) : p.status === "Open" && p.listing && p.owner !== me ? (
      <button onClick={() => (publicKey ? buyListed(p) : openConnect())} disabled={busy === p.address} className="btn-accent min-h-11 w-full">
        {!publicKey ? "Connect a wallet to buy" : busy === p.address ? "Buying…" : `Buy for ${fmtUsd(p.listing.price)}`}
      </button>
    ) : p.status === "Open" && publicKey && p.owner === me ? (
      <div className="space-y-2">
        <button onClick={() => askOffer(p)} disabled={busy === p.address} className="btn-quiet min-h-11 w-full">
          {busy === p.address ? "Working…" : "Sell it back now"}
        </button>
        {trade(p)}
      </div>
    ) : ended(p) ? (
      <button onClick={() => setSharing(p)} className="btn-quiet min-h-11 w-full gap-2">
        <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M8 10V2m0 0L5 5m3-3 3 3M3 9v4h10V9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Share
      </button>
    ) : null;
  // Make it a token, then send it, put it on sale, or take it off sale.
  const trade = (p: P) => {
    if (!publicKey) return null;
    const policy = new PublicKey(p.address);
    if (!p.tokenized)
      return (
        <button
          onClick={() =>
            run(p, "Making your cover a token", tokenizeIxs(publicKey, policy), "Your cover is now a token in your wallet. Whoever holds it gets the payout, so you can send it or sell it.")
          }
          disabled={busy === p.address}
          className="btn-quiet min-h-11 w-full"
        >
          Make it a token you can sell or send
        </button>
      );
    if (panel?.address === p.address)
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitPanel(p);
          }}
          className="space-y-2"
        >
          <label className="block text-xs text-ink-3" htmlFor={`f-${p.address}`}>
            {panel.kind === "send" ? "Send to this wallet" : "Your price in USDC"}
          </label>
          <input
            id={`f-${p.address}`}
            className="field w-full"
            inputMode={panel.kind === "list" ? "decimal" : "text"}
            autoComplete="off"
            value={field}
            onChange={(e) => setField(e.target.value)}
            placeholder={panel.kind === "send" ? "Solana address" : "5.00"}
          />
          <div className="flex gap-2">
            <button type="button" onClick={() => setPanel(null)} className="btn-quiet min-h-11 flex-1">
              Cancel
            </button>
            <button type="submit" disabled={busy === p.address} className="btn-accent min-h-11 flex-1">
              {busy === p.address ? "Working…" : panel.kind === "send" ? "Send cover" : "Put on sale"}
            </button>
          </div>
          {panel.kind === "list" && <p className="text-xs text-ink-3">Anyone can buy it at this price until it ends, and the USDC comes straight to you.</p>}
        </form>
      );
    if (p.listing)
      return (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-[13px] text-ink-2">
            On sale for <span className="num font-semibold text-ink">{fmtUsd(p.listing.price)}</span>
          </span>
          <button onClick={() => run(p, "Taking your cover off sale", cancelListIxs(publicKey, policy), "Your cover is off sale.")} disabled={busy === p.address} className="btn-quiet min-h-11">
            Take off sale
          </button>
        </div>
      );
    return (
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => {
            setPanel({ address: p.address, kind: "send" });
            setField("");
          }}
          className="btn-quiet min-h-11"
        >
          Send
        </button>
        <button
          onClick={() => {
            setPanel({ address: p.address, kind: "list" });
            setField("");
          }}
          className="btn-quiet min-h-11"
        >
          Sell to anyone
        </button>
      </div>
    );
  };
  const forSale = all.filter((p) => p.listing && p.status === "Open").length;
  const paidTotal = all.reduce((t, p) => t + (p.status === "Paid out" ? p.payout || 0 : 0), 0);
  const open = all.filter((p) => p.status === "Open").length;
  return (
    <div className="space-y-4">
      <PageHead title="Covers" lede="Every cover sold, read live from Solana." />
      <div className="grid grid-cols-2 gap-3">
        <div className="card">
          <div className="text-sm text-ink-2">Open now</div>
          <div className="big text-[52px] text-ink">{loaded ? open : "…"}</div>
        </div>
        <div className="card">
          <div className="text-sm text-ink-2">Paid out</div>
          <div className="big text-[52px] text-accent">{loaded ? fmtUsd(paidTotal, 0) : "…"}</div>
        </div>
      </div>
      {plans.length > 0 && (
        <section className="card space-y-3">
          <h2 className="text-[17px] font-bold text-ink">Renewing for you</h2>
          {plans.map((pl) => (
            <div key={pl.address} className="space-y-2 border-t border-line pt-3 first:border-0 first:pt-0">
              <p className="text-[15px] font-semibold text-ink">
                {fmtUsd(pl.cover, 0)} of {names[pl.mint] ?? short(pl.mint)}, {pl.floorPct}% floor, every {pl.tenorDays === 1 ? "day" : `${pl.tenorDays} days`}
              </p>
              <div className="grid grid-cols-2 gap-y-1 text-sm num">
                <span className="text-ink-2">Covers bought</span>
                <span className="text-right text-ink">{pl.periods}</span>
                <span className="text-ink-2">Spent so far</span>
                <span className="text-right text-ink">{fmtUsd(pl.spent)}</span>
                <span className="text-ink-2">Left in the budget</span>
                <span className="text-right font-bold text-ink">{fmtUsd(pl.left)}</span>
                <span className="text-ink-2">{pl.status === "out of budget" ? "Status" : "Next one starts"}</span>
                <span className="text-right text-ink">
                  {pl.status === "out of budget" ? "Budget used up" : pl.currentExpiry * 1000 > now ? new Date(pl.currentExpiry * 1000).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "Any minute"}
                </span>
              </div>
              <button onClick={() => stopPlan(pl)} disabled={busy === pl.address} className="btn-quiet min-h-11 w-full">
                {busy === pl.address ? "Stopping…" : `Stop and get ${fmtUsd(pl.left)} back`}
              </button>
            </div>
          ))}
        </section>
      )}
      <div className="flex flex-wrap gap-2 px-1">
        <Segmented
          label="Which covers"
          options={publicKey ? (["All", "Mine", "For sale"] as const) : (["All", "For sale"] as const)}
          value={view}
          onChange={(o) => setView(o)}
        />
        <Segmented label="How much to show" options={["Simple", "Details"] as const} value={full ? "Details" : "Simple"} onChange={(o) => setFull(o === "Details")} />
      </div>
      {forSale > 0 && view !== "For sale" && (
        <button onClick={() => setView("For sale")} className="dark-panel flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left text-sm">
          <span>
            {forSale === 1 ? "1 cover is" : `${forSale} covers are`} for sale. Buy one and its payout is yours.
          </span>
          <span aria-hidden>→</span>
        </button>
      )}
      {msg && (
        <div role="status" className="card py-4 text-sm">
          {msg}
        </div>
      )}
      {offer && (
        <div role="status" className="card space-y-1 py-4 text-sm">
          <p>
            The vault will buy your {offer.symbol} cover back for <span className="font-semibold num">{fmtUsd(offer.offer)}</span>. You paid{" "}
            <span className="num">{fmtUsd(offer.premium)}</span>.
          </p>
          <p className="text-ink-2">
            {offer.symbol} is at {fmtPrice(offer.spot)} on CoinGecko, {offer.spot >= offer.s0 ? "up" : "down"} {pct(Math.abs(offer.spot / offer.s0 - 1))} since you bought.{" "}
            {offer.capped
              ? "Since the price hasn't fallen, you get back the unused share of what you paid."
              : `The cover is worth ${fmtUsd(offer.value)} now, and the vault pays 85% of that.`}{" "}
            The price holds for 90 seconds.
          </p>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.map((p) => (
          <article key={p.address} className="card space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <a className="text-[17px] font-bold text-ink hover:underline" href={explorer("address", p.address)} target="_blank" rel="noreferrer">
                  {names[p.mint] ?? short(p.mint)}
                </a>
                <div className="text-[13px] text-ink-2 num">
                  {days(p)} of cover{p.tokenized ? " · a token" : ""}
                </div>
              </div>
              {p.status === "Paid out" ? (
                <Pill tone="good">Paid out</Pill>
              ) : p.status === "Sold back" ? (
                <Pill>Sold back</Pill>
              ) : p.status === "Open" ? (
                <Pill tone="accent">{left(p.expiry, now)}</Pill>
              ) : (
                <Pill>Ended</Pill>
              )}
            </div>
            <div>
              <div className="text-xs text-ink-3">
                {p.status === "Paid out" ? "Paid to the wallet" : p.status === "Sold back" ? "Sold back for" : "Protected"}
              </div>
              <div className={`big text-[44px] ${p.status === "Paid out" ? "text-accent" : "text-ink"}`}>
                {p.status === "Paid out" ? `+${fmtUsd(p.payout)}` : p.status === "Sold back" ? fmtUsd(p.payout) : fmtUsd(p.cover, 0)}
              </div>
              <div className="text-[13px] text-ink-2 num">
                {p.status === "Open" ? `Paid if it ends below ${fmtPrice(p.floor)}` : p.status === "Expired, no payout" ? `It stayed above ${fmtPrice(p.floor)}` : `Cost ${fmtUsd(p.premium)}`}
              </div>
            </div>
            {p.listing && p.status === "Open" && p.owner !== me && (
              <div className="text-[13px] font-semibold text-accent num">
                For sale at {fmtUsd(p.listing.price)}. It pays up to {fmtUsd(p.maxPayout)}.
              </div>
            )}
            {full && (
              <div className="grid grid-cols-2 gap-y-1 border-t border-line pt-3 text-[13px] num">
                <span className="text-ink-2">Protected</span>
                <span className="text-right">{fmtUsd(p.cover, 0)}</span>
                <span className="text-ink-2">Cost</span>
                <span className="text-right">{fmtUsd(p.premium)}</span>
                <span className="text-ink-2">Bought at</span>
                <span className="text-right">{fmtPrice(p.s0)}</span>
                <span className="text-ink-2">Floor</span>
                <span className="text-right">{fmtPrice(p.floor)}</span>
                {p.settlePrice > 0 && (
                  <>
                    <span className="text-ink-2">Settled at</span>
                    <span className="text-right">{fmtPrice(p.settlePrice)}</span>
                  </>
                )}
                <span className="text-ink-2">Ends</span>
                <span className="text-right">{new Date(p.expiry * 1000).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            )}
            {action(p)}
          </article>
        ))}
      </div>
      {!list.length && <p className="card p-8 text-center text-sm text-ink-3">{!loaded ? "Loading covers…" : view === "For sale" ? "Nothing is for sale right now." : "No covers yet."}</p>}
      <p className="px-2 text-xs text-ink-3">
        Before it ends, the owner can sell a cover back to the vault at a price signed from CoinGecko&apos;s price now. Anyone can settle a cover once it ends. It settles on the
        average CoinGecko price over its last hours, and the program checks the signed price before it pays. An owner can also make a cover into a token: whoever
        holds the token owns the cover, so it can be sent or sold to anyone, and the payout goes to whoever holds it at the end.
      </p>
      {sharing && <ShareSheet p={sharing} name={names[sharing.mint] ?? "token"} onClose={() => setSharing(null)} />}
    </div>
  );
}

/** The share card for a cover that ended: the picture comes from the chain, so it can't be dressed up. */
function ShareSheet({ p, name, onClose }: { p: P; name: string; onClose: () => void }) {
  const src = `/api/share/${p.address}`;
  const [note, setNote] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const text =
    p.status === "Paid out" ? `${name} fell and Parachute paid me ${fmtUsd(p.payout)}.` : p.status === "Sold back" ? `Sold my ${name} cover back for ${fmtUsd(p.payout)}.` : `My ${name} cover ended. No payout needed.`;

  async function share() {
    setWorking(true);
    setNote(null);
    try {
      const blob = await fetch(src).then((r) => r.blob());
      const file = new File([blob], `parachute-${name.toLowerCase()}.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text });
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
        setNote("Saved the picture to your downloads.");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNote("Couldn't share it. Press and hold the picture to save it.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center" onClick={onClose} role="dialog" aria-modal="true" aria-label="Share this cover">
      <div className="sheet w-full max-w-sm space-y-3 rounded-[32px] bg-surface p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={text} width={1160} height={1300} className="h-auto w-full rounded-[24px] bg-sunk" />
        <a
          href={xPostLink(`${text} Put a floor under your ${name} too:`, blinkLink(location.origin, p.mint))}
          target="_blank"
          rel="noreferrer"
          className="btn-accent w-full gap-2"
        >
          <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.3L5.3 21H2.2l7.3-8.3L2 3h6.3l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" />
          </svg>
          Post on X
        </a>
        <div className="flex gap-2">
          <button onClick={onClose} className="btn-quiet flex-1">
            Close
          </button>
          <button onClick={share} disabled={working} className="btn-quiet flex-1">
            {working ? "Getting it…" : "Share picture"}
          </button>
        </div>
        <p className="px-2 text-center text-xs text-ink-3">The post links to a Blink, so people can buy the same cover from X.</p>
        {note && <p className="px-2 text-center text-xs text-ink-2">{note}</p>}
      </div>
    </div>
  );
}
