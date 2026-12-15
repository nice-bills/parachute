"use client";
// Creator-backed floors. A token's creator puts test USDC aside, and each wallet can claim one
// free floor on that token while the offer is open: if the token drops past the floor, that
// wallet gets paid back. Whatever isn't used goes back to the creator when the offer ends.
import Dock from "@/components/Dock";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { useConnectSheet, useTxFinished } from "@/components/WalletConnect";
import { labelNextPhoneTx, type TxDone } from "@/lib/deeplinkWallet";
import { PageHead, Pill, Segmented, SlideToConfirm } from "@/components/ui";
import { backIxs, claimBackedIxs, closeBackingIxs, sendWith, walletFunds, fmtUsd, short, explorer, xPostLink, SignedQuote } from "@/lib/client";
import { layerFor } from "@/lib/pricing";

type Offer = {
  address: string; creator: string; mint: string; symbol: string | null; cover: number; floorPct: number; tenorDays: number;
  maxPremium: number; left: number; budget: number; spent: number; claims: number; claimsLeft: number; upTo: number;
  endsAt: number; open: boolean; claimedByYou?: boolean;
};
type Price = { symbol: string; name: string; mint: string; perBuyer: number };
type TokenPreview = {
  error?: string;
  refusal?: string | null;
  coin?: { symbol: string; name: string; mint: string | null };
  grid?: { tenor: number; floorPct: number; ok: boolean; reason?: string; rate: number }[];
};

const FLOORS = [10, 20, 30] as const;
const LENGTHS = [1, 3, 7] as const;
const COVERS = [25, 50, 100, 250] as const;
const OPEN_FOR = [1, 3, 7] as const;
/** Room for the token's price to move between now and a buyer's claim. */
const HEADROOM = 1.3;

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
const upTo = (cover: number, floorPct: number) => {
  const l = layerFor(floorPct);
  return cover * (l.limitDrop - l.floorDrop);
};
function endsIn(endsAt: number, now: number) {
  const s = endsAt - now / 1000;
  if (s <= 0) return "ended";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `ends in ${d}d ${h}h` : h ? `ends in ${h}h ${m}m` : `ends in ${m}m`;
}

function OfferCard({
  o,
  big,
  me,
  now,
  busy,
  link,
  onClaim,
  onTakeBack,
  onCopy,
}: {
  o: Offer;
  big?: boolean;
  me?: string;
  now: number;
  busy: string | null;
  link: (id: string) => string;
  onClaim: (o: Offer) => void;
  onTakeBack: (o: Offer) => void;
  onCopy: (o: Offer) => void;
}) {
  const sym = o.symbol ?? short(o.mint);
  const mine = me === o.creator;
  const ended = o.endsAt <= now / 1000;
  const claimable = o.open && !ended && o.claimsLeft > 0 && o.left >= o.maxPremium;
  return (
    <article className="card space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`${big ? "text-[20px]" : "text-[17px]"} font-bold text-ink`}>Free {o.floorPct}% floor on {sym}</p>
          <p className="text-sm text-ink-2">
            Paid for by {mine ? "you" : short(o.creator)} · {ended ? "ended" : endsIn(o.endsAt, now)}
          </p>
        </div>
        {o.claimedByYou ? (
          <Pill tone="good">You have yours</Pill>
        ) : claimable ? (
          <Pill tone="accent">{o.claimsLeft} left</Pill>
        ) : (
          <Pill>{ended ? "Ended" : !o.open ? "Closed" : "All claimed"}</Pill>
        )}
      </div>
      <p className="text-[15px] leading-relaxed text-ink">
        If {sym} falls more than {o.floorPct}% in the {days(o.tenorDays)} after you claim, you get up to{" "}
        <span className="font-bold text-accent num">{fmtUsd(o.upTo, 0)}</span> back. It costs you nothing. One per wallet.
      </p>
      {o.claimedByYou ? null : claimable ? (
        <button onClick={() => onClaim(o)} disabled={busy === o.address} className="btn-accent min-h-11 w-full">
          {busy === o.address ? "Claiming…" : me ? "Claim my free floor" : "Connect a wallet to claim"}
        </button>
      ) : null}
      {mine && (
        <div className="space-y-2 border-t border-line pt-3 text-sm">
          <div className="grid grid-cols-2 gap-y-1 num">
            <span className="text-ink-2">Claimed</span>
            <span className="text-right text-ink">{o.claims}</span>
            <span className="text-ink-2">Spent</span>
            <span className="text-right text-ink">{fmtUsd(o.spent)}</span>
            <span className="text-ink-2">Still set aside</span>
            <span className="text-right text-ink">{fmtUsd(o.left)}</span>
          </div>
          {ended ? (
            <button onClick={() => onTakeBack(o)} disabled={busy === o.address} className="btn-quiet min-h-11 w-full">
              Take back {fmtUsd(o.left)}
            </button>
          ) : (
            <p className="text-xs text-ink-3">You can take back what&apos;s left once the offer ends.</p>
          )}
        </div>
      )}
      {big && (
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => onCopy(o)} className="btn-quiet min-h-11">
            Copy link
          </button>
          <a
            className="btn-quiet min-h-11"
            target="_blank"
            rel="noreferrer"
            href={xPostLink(`Holding ${sym}? Claim a free ${o.floorPct}% floor for ${days(o.tenorDays)}, paid for by the team:`, link(o.address))}
          >
            Post on X
          </a>
        </div>
      )}
    </article>
  );
}

export default function Back() {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const { open: openConnect } = useConnectSheet();
  const [usdcMint, setUsdcMint] = useState<string | null>(null);
  const [funds, setFunds] = useState<{ sol: number; usdc: number } | null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [started, setStarted] = useState<string | null>(null);

  // The creator's form.
  const [token, setToken] = useState("BONK");
  const [floorPct, setFloorPct] = useState<(typeof FLOORS)[number]>(20);
  const [tenor, setTenor] = useState<(typeof LENGTHS)[number]>(7);
  const [cover, setCover] = useState<(typeof COVERS)[number]>(100);
  const [buyers, setBuyers] = useState("20");
  const [openDays, setOpenDays] = useState<(typeof OPEN_FOR)[number]>(3);
  const [tokData, setTokData] = useState<TokenPreview | null>(null);
  const [tokErr, setTokErr] = useState<string | null>(null);

  const { price, priceErr } = useMemo<{ price: Price | null; priceErr: string | null }>(() => {
    if (!token.trim()) return { price: null, priceErr: null };
    if (tokErr) return { price: null, priceErr: tokErr };
    if (!tokData) return { price: null, priceErr: null };
    if (tokData.error) return { price: null, priceErr: tokData.error };
    if (tokData.refusal) return { price: null, priceErr: tokData.refusal };
    if (!tokData.coin?.mint) return { price: null, priceErr: "This token has no Solana mint address on CoinGecko." };
    const q = tokData.grid?.find((g) => g.tenor === tenor && g.floorPct === floorPct);
    if (!q) return { price: null, priceErr: "Not offered at this length and floor." };
    if (!q.ok) return { price: null, priceErr: q.reason ?? "Not offered at this floor." };
    return {
      price: { symbol: tokData.coin.symbol.toUpperCase(), name: tokData.coin.name, mint: tokData.coin.mint, perBuyer: q.rate * cover },
      priceErr: null,
    };
  }, [token, tokData, tokErr, tenor, floorPct, cover]);

  const n = Math.max(0, Math.floor(Number(buyers) || 0));
  const maxPremium = price ? Math.ceil(price.perBuyer * HEADROOM * 100) / 100 : 0;
  const budget = Math.round(maxPremium * n * 100) / 100;

  const load = useCallback(async () => {
    const w = publicKey ? `wallet=${publicKey.toBase58()}` : "";
    const r = await fetch(`/api/backings?${w}`).then((r) => r.json()).catch(() => null);
    if (r?.backings) setOffers(r.backings);
    setLoaded(true);
    setNow(Date.now());
  }, [publicKey]);
  const loadFunds = useCallback(async () => {
    if (!publicKey || !usdcMint) return setFunds(null);
    setFunds(await walletFunds(connection, publicKey, new PublicKey(usdcMint)).catch(() => null));
  }, [connection, publicKey, usdcMint]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    if (id) setFocus(id);
    fetch("/api/vault")
      .then((r) => r.json())
      .then((v) => v.usdcMint && setUsdcMint(v.usdcMint))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    loadFunds();
  }, [loadFunds]);

  // Live CoinGecko preview for anyone, even before connecting a wallet.
  useEffect(() => {
    const q = token.trim();
    if (!q) {
      setTokData(null);
      setTokErr(null);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      setTokErr(null);
      const r = (await fetch(`/api/token?q=${encodeURIComponent(q)}`)
        .then((res) => res.json())
        .catch(() => ({ error: "Couldn't reach the price right now. Try again in a moment." }))) as TokenPreview;
      if (!live) return;
      if (r.error) {
        setTokData(null);
        setTokErr(r.error);
      } else {
        setTokData(r);
      }
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [token]);

  useTxFinished(
    useCallback(
      (d: TxDone) => {
        setBusy(null);
        setMsg(d.ok ? `${d.label ?? "It"} went through.` : d.error ?? "It didn't go through.");
        load();
        loadFunds();
      },
      [load, loadFunds],
    ),
  );

  async function start() {
    if (!publicKey || !usdcMint || !price) return;
    setBusy("start");
    setMsg(null);
    try {
      const { backing, ixs } = backIxs(publicKey, new PublicKey(usdcMint), {
        coveredMint: new PublicKey(price.mint), coverUsd: cover, floorPct, tenorDays: tenor,
        maxPremium: BigInt(Math.round(maxPremium * 1e6)), openDays, budget: BigInt(Math.round(budget * 1e6)),
      });
      labelNextPhoneTx(`Free floors on ${price.symbol}`);
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), ixs);
      setStarted(backing.toBase58());
      setFocus(backing.toBase58());
      window.history.replaceState(null, "", `/back?id=${backing.toBase58()}`);
      load();
      loadFunds();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function claim(o: Offer) {
    if (!publicKey) return openConnect();
    setBusy(o.address);
    setMsg(null);
    try {
      const sq = (await fetch("/api/backings/claim", {
        method: "POST",
        body: JSON.stringify({ backing: o.address, buyer: publicKey.toBase58() }),
      }).then((r) => r.json())) as SignedQuote & { error?: string };
      if (sq.error) throw new Error(sq.error);
      labelNextPhoneTx(`Your free ${o.symbol ?? "token"} floor`);
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), claimBackedIxs(sq, new PublicKey(o.address)));
      setMsg(`Done. Your free ${o.symbol ?? ""} floor is running. You can see it under Covers.`);
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function takeBack(o: Offer) {
    if (!publicKey || !usdcMint) return;
    setBusy(o.address);
    setMsg(null);
    try {
      labelNextPhoneTx("Taking back what's left");
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), closeBackingIxs(publicKey, new PublicKey(o.address), new PublicKey(usdcMint)));
      setMsg(`${fmtUsd(o.left)} came back to your wallet. The floors people claimed keep running.`);
      load();
      loadFunds();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function getTestFunds() {
    if (!publicKey) return;
    setBusy("faucet");
    setMsg(null);
    try {
      const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58() }) }).then((res) => res.json());
      if (r.error) throw new Error(r.error);
      await new Promise((ok) => setTimeout(ok, 1500));
      await loadFunds();
      setMsg("Sent 1,000 test USDC to your wallet.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const link = (id: string) => `${typeof window === "undefined" ? "" : window.location.origin}/back?id=${id}`;
  const focused = focus ? offers.find((o) => o.address === focus) : null;
  const rest = offers.filter((o) => o.address !== focus);
  const short$ = funds && budget > funds.usdc;
  const me = publicKey?.toBase58();
  const copyOffer = (o: Offer) => {
    navigator.clipboard
      ?.writeText(link(o.address))
      .then(() => setMsg("Link copied."))
      .catch(() => {});
  };

  return (
    <div className="space-y-4">
      <PageHead
        eyebrow="Free floors"
        title="Give your buyers a free floor"
        lede="A token's team puts money aside. Each wallet that claims gets a free floor for a few days: if the token falls past it, they get paid back. Whatever isn't used goes back to the team."
      />

      {msg && (
        <div role="status" className="card py-4 text-sm">
          {msg}
        </div>
      )}

      {started && focused && <p className="px-2 text-sm text-ink-2">Your offer is live. Share this link so your buyers can claim.</p>}
      {focused && <OfferCard o={focused} big me={me} now={now} busy={busy} link={link} onClaim={claim} onTakeBack={takeBack} onCopy={copyOffer} />}
      {focus && !focused && !loaded && <p className="card p-6 text-center text-sm text-ink-3">Loading the offer…</p>}
      {focus && !focused && loaded && <p className="card p-6 text-center text-sm text-ink-3">That offer wasn&apos;t found. It may have closed.</p>}

      <section className="card space-y-4">
        <h2 className="text-[17px] font-bold text-ink">Start an offer for your token</h2>
        <div className="space-y-1.5">
          <label htmlFor="token" className="block text-sm text-ink-2">
            Token name or address
          </label>
          <input id="token" value={token} onChange={(e) => setToken(e.target.value)} className="field w-full" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm text-ink-2">Pays if it falls more than</p>
          <Segmented label="Floor" options={FLOORS} value={floorPct} onChange={setFloorPct} render={(v) => `${v}%`} wide />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm text-ink-2">Each floor lasts</p>
          <Segmented label="Length" options={LENGTHS} value={tenor} onChange={setTenor} render={days} wide />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm text-ink-2">Cover for each buyer (pays up to {fmtUsd(upTo(cover, floorPct), 0)})</p>
          <Segmented label="Cover" options={COVERS} value={cover} onChange={setCover} render={(v) => `$${v}`} wide />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="buyers" className="block text-sm text-ink-2">
              How many buyers
            </label>
            <input id="buyers" inputMode="numeric" value={buyers} onChange={(e) => setBuyers(e.target.value.replace(/\D/g, "").slice(0, 4))} className="field w-full num" />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm text-ink-2">Open to claim for</p>
            <Segmented label="Open for" options={OPEN_FOR} value={openDays} onChange={setOpenDays} render={(v) => `${v}d`} wide />
          </div>
        </div>

        {priceErr ? (
          <p className="text-sm text-bad">{priceErr}</p>
        ) : price ? (
          <div className="space-y-3 border-t border-line pt-3">
            <p className="text-[15px] leading-relaxed text-ink">
              One free floor on {price.symbol} costs about <span className="num font-semibold">{fmtUsd(price.perBuyer)}</span> today. You set aside up to{" "}
              <span className="num font-semibold">{fmtUsd(maxPremium)}</span> for each buyer, in case the price moves.
            </p>
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-ink-2">You put in now</span>
              <span className="big text-[32px] text-ink num">{fmtUsd(budget)}</span>
            </div>
            <p className="text-xs text-ink-3">Test USDC on devnet. What isn&apos;t used comes back to you after {days(openDays)}.</p>
            {short$ && (
              <p className="text-xs text-warn">
                Your wallet has {fmtUsd(funds.usdc)} test USDC and needs {fmtUsd(budget)}.{" "}
                <button onClick={getTestFunds} disabled={busy === "faucet"} className="font-semibold text-accent underline disabled:opacity-50">
                  {busy === "faucet" ? "Sending…" : "Get test USDC"}
                </button>{" "}
                (or open the top-right ··· menu on desktop / More on mobile).
              </p>
            )}
            {!publicKey ? (
              <button onClick={openConnect} className="btn-accent min-h-11 w-full">
                Connect a wallet to start the offer
              </button>
            ) : (
              <div className="hidden lg:block">
                <SlideToConfirm label="Slide to start the offer" right={fmtUsd(budget)} onConfirm={start} disabled={!usdcMint || n < 1 || !!short$} busy={busy === "start" ? "Starting…" : undefined} />
              </div>
            )}
          </div>
        ) : token.trim() ? (
          <p className="text-sm text-ink-3">Working out the cost…</p>
        ) : (
          <p className="text-sm text-ink-3">Enter a token name or Solana mint address to see the cost.</p>
        )}
      </section>

      {rest.length > 0 && (
        <section className="space-y-3">
          <h2 className="px-2 text-[17px] font-bold text-ink">Offers you can claim</h2>
          {rest.map((o) => (
            <OfferCard key={o.address} o={o} me={me} now={now} busy={busy} link={link} onClaim={claim} onTakeBack={takeBack} onCopy={copyOffer} />
          ))}
        </section>
      )}
      {loaded && !offers.length && !focus && <p className="card p-8 text-center text-sm text-ink-3">No offers yet. Start the first one above.</p>}

      <p className="px-2 text-xs text-ink-3">
        The money sits in the Parachute program on Solana, not with us. Each claim is priced from fresh CoinGecko data, and the program checks it matches the offer&apos;s
        terms before the offer pays.{" "}
        <a className="underline" href={explorer("address", "4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP")} target="_blank" rel="noreferrer">
          See the program
        </a>
        .
      </p>

      {publicKey && price && !focus && (
        <Dock>
          <p className="truncate px-3 pt-1 text-[13px] text-ink-2 num">
            {n} free floors on {price.symbol} · you put in <span className="font-bold text-ink">{fmtUsd(budget)}</span>
          </p>
          <SlideToConfirm label="Slide to start the offer" right={fmtUsd(budget)} onConfirm={start} disabled={!usdcMint || n < 1 || !!short$} busy={busy === "start" ? "Starting…" : undefined} />
        </Dock>
      )}
    </div>
  );
}
