"use client";
import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { fmtPrice, fmtUsd, short, explorer, pct, sellBackIxs, sendWith, type SignedSale } from "@/lib/client";
import { labelNextPhoneTx } from "@/lib/deeplinkWallet";
import { PageHead, Pill, Segmented } from "@/components/ui";

type P = {
  address: string; owner: string; mint: string; cover: number; premium: number; maxPayout: number; s0: number;
  floor: number; limit: number; start: number; expiry: number; status: string; settlePrice: number; payout: number;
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
  const [offer, setOffer] = useState<Offer | null>(null);
  const [usdcMint, setUsdcMint] = useState<string | null>(null);
  const [all, setAll] = useState<P[]>([]);
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [now, setNow] = useState(0);
  const [full, setFull] = useState(false);

  const load = useCallback(async () => {
    const v = await fetch("/api/vault").then((r) => r.json());
    if (v.policies) setAll(v.policies);
    if (v.usdcMint) setUsdcMint(v.usdcMint);
    setNow(Date.now());
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    const missing = [...new Set(all.map((p) => p.mint))].filter((m) => !names[m]);
    if (!missing.length) return;
    fetch(`/api/names?mints=${missing.join(",")}`)
      .then((r) => r.json())
      .then((n) => setNames((x) => ({ ...x, ...n })))
      .catch(() => undefined);
  }, [all, names]);

  async function settle(p: P) {
    setBusy(p.address);
    setMsg(null);
    const r = await fetch("/api/settle", { method: "POST", body: JSON.stringify({ policy: p.address }) }).then((r) => r.json());
    setBusy(null);
    if (r.error) return setMsg(r.error);
    setMsg(`Settled at ${fmtPrice(r.settlePrice)}, the average of ${r.points} CoinGecko prices before expiry (floor ${fmtPrice(r.floor)}).`);
    load();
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
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const list = mine && publicKey ? all.filter((p) => p.owner === publicKey.toBase58()) : all;
  const status = (p: P) =>
    p.status === "Open" && now > 0 && p.expiry * 1000 <= now ? (
      <button onClick={() => settle(p)} disabled={busy === p.address} className="btn-accent min-h-9 px-4 text-[13px]">
        {busy === p.address ? "Settling…" : "Settle now"}
      </button>
    ) : p.status === "Paid out" ? (
      <Pill tone="good">Paid {fmtUsd(p.payout)}</Pill>
    ) : p.status === "Sold back" ? (
      <Pill>Sold back for {fmtUsd(p.payout)}</Pill>
    ) : p.status === "Open" && offer?.address === p.address ? (
      <span className="flex items-center gap-2">
        <button onClick={() => setOffer(null)} className="text-[13px] font-semibold text-ink-2 hover:text-ink">
          Keep it
        </button>
        <button onClick={() => sell(offer)} disabled={busy === p.address} className="btn-accent min-h-9 px-4 text-[13px]">
          {busy === p.address ? "Selling…" : `Sell for ${fmtUsd(offer.offer)}`}
        </button>
      </span>
    ) : p.status === "Open" ? (
      <span className="flex items-center justify-end gap-2">
        <Pill tone="accent">{left(p.expiry, now)}</Pill>
        {publicKey && p.owner === publicKey.toBase58() && (
          <button onClick={() => askOffer(p)} disabled={busy === p.address} className="btn-quiet min-h-9 px-3 text-[13px]">
            {busy === p.address ? "Pricing…" : "Sell back"}
          </button>
        )}
      </span>
    ) : (
      <Pill>Ended, no payout</Pill>
    );
  const paidTotal = all.reduce((t, p) => t + (p.payout || 0), 0);
  const open = all.filter((p) => p.status === "Open").length;
  return (
    <div className="space-y-8">
      <PageHead
        title="Policies"
        lede={`Every policy sold, read live from Solana. ${open} open, ${fmtUsd(paidTotal, 0)} paid out so far.`}
      >
        <div className="flex flex-wrap gap-2">
          {publicKey && (
            <Segmented label="Whose policies" options={["All", "Mine"] as const} value={mine ? "Mine" : "All"} onChange={(o) => setMine(o === "Mine")} />
          )}
          <Segmented label="How much to show" options={["Simple", "Details"] as const} value={full ? "Details" : "Simple"} onChange={(o) => setFull(o === "Details")} />
        </div>
      </PageHead>
      {msg && <div role="status" className="rounded-2xl bg-surface px-4 py-3 text-sm text-ink">{msg}</div>}
      {offer && (
        <div role="status" className="space-y-1 rounded-2xl bg-surface px-4 py-3 text-sm">
          <p className="text-ink">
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

      <div className="space-y-2 md:hidden">
        {list.map((p) => (
          <div key={p.address} className="rounded-[22px] bg-surface p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <a className="font-semibold text-ink" href={explorer("address", p.address)} target="_blank" rel="noreferrer">
                  {names[p.mint] ?? short(p.mint)}
                </a>
                <div className="text-[13px] text-ink-2 num">
                  {fmtUsd(p.cover, 0)} for {Math.round((p.expiry - p.start) / 86400)} days
                </div>
              </div>
              {status(p)}
            </div>
            {full && (
              <div className="mt-3 grid grid-cols-2 gap-y-1 border-t border-paper pt-3 text-[13px] num">
                <span className="text-ink-2">Paid</span>
                <span className="text-right">{fmtUsd(p.premium)}</span>
                <span className="text-ink-2">Bought at</span>
                <span className="text-right">{fmtPrice(p.s0)}</span>
                <span className="text-ink-2">Floor</span>
                <span className="text-right">{fmtPrice(p.floor)}</span>
                <span className="text-ink-2">Ends</span>
                <span className="text-right">{new Date(p.expiry * 1000).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              </div>
            )}
          </div>
        ))}
        {!list.length && <p className="rounded-[22px] bg-surface p-8 text-center text-sm text-ink-3">No policies yet.</p>}
      </div>

      <div className="hidden overflow-x-auto rounded-[22px] bg-surface md:block">
        <table className="w-full text-sm num">
          <thead className="text-left text-xs text-ink-3">
            <tr>
              <th className="p-4 font-normal">Token</th>
              <th className="p-4 text-right font-normal">Protected</th>
              {full && <th className="p-4 text-right font-normal">Paid</th>}
              {full && <th className="p-4 text-right font-normal">Bought at</th>}
              {full && <th className="p-4 text-right font-normal">Floor</th>}
              {full && <th className="p-4 text-right font-normal">Ends</th>}
              <th className="p-4 text-right font-normal">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.address} className="border-t border-paper">
                <td className="p-4">
                  <a className="font-semibold text-ink hover:underline" href={explorer("address", p.address)} target="_blank" rel="noreferrer">
                    {names[p.mint] ?? short(p.mint)}
                  </a>
                  <span className="ml-2 text-xs text-ink-3">{Math.round((p.expiry - p.start) / 86400)}-day</span>
                </td>
                <td className="p-4 text-right">{fmtUsd(p.cover, 0)}</td>
                {full && <td className="p-4 text-right">{fmtUsd(p.premium)}</td>}
                {full && <td className="p-4 text-right">{fmtPrice(p.s0)}</td>}
                {full && <td className="p-4 text-right">{fmtPrice(p.floor)}</td>}
                {full && <td className="p-4 text-right">{new Date(p.expiry * 1000).toLocaleString()}</td>}
                <td className="p-4 text-right">{status(p)}</td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td colSpan={full ? 7 : 3} className="p-8 text-center text-ink-3">
                  No policies yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink-3">
        Before it ends, the owner can sell a policy back to the vault at a price signed from CoinGecko&apos;s price now. Anyone can settle a policy once it ends. It settles on the average CoinGecko price over its last hours, and the program
        checks the signed price before it pays.
      </p>
    </div>
  );
}
