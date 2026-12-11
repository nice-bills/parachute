"use client";
import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { fmtPrice, fmtUsd, short, explorer } from "@/lib/client";

type P = {
  address: string; owner: string; mint: string; cover: number; premium: number; maxPayout: number; s0: number;
  floor: number; limit: number; start: number; expiry: number; status: string; settlePrice: number; payout: number;
};

function left(expiry: number, now: number) {
  const s = expiry - now / 1000;
  if (s <= 0) return "expired";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`;
}

export default function Policies() {
  const { publicKey } = useWallet();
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

  const list = mine && publicKey ? all.filter((p) => p.owner === publicKey.toBase58()) : all;
  const status = (p: P) =>
    p.status === "Open" && now > 0 && p.expiry * 1000 <= now ? (
      <button
        onClick={() => settle(p)}
        disabled={busy === p.address}
        className="min-h-9 rounded-lg bg-ink px-3 text-xs font-medium text-paper hover:bg-ink/85 transition-colors disabled:opacity-50"
      >
        {busy === p.address ? "Settling…" : "Settle now"}
      </button>
    ) : p.status === "Paid out" ? (
      <span className="text-good">Paid {fmtUsd(p.payout)}</span>
    ) : p.status === "Open" ? (
      <span className="text-ink-2">{left(p.expiry, now)}</span>
    ) : (
      <span className="text-ink-3">Ended, no payout</span>
    );
  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-[34px] font-display font-extrabold leading-[1.1] tracking-[-0.03em] text-ink md:text-5xl">Policies</h1>
          <p className="text-ink-2">Every policy sold, read live from Solana.</p>
        </div>
        <div className="flex items-center gap-4 text-sm text-ink-2">
          {publicKey && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> Show details
          </label>
        </div>
      </div>
      {msg && <div className="rounded-lg bg-ink/[0.04] px-4 py-3 text-sm">{msg}</div>}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm num">
          <thead className="text-xs text-ink-3 text-left">
            <tr className="border-b border-line">
              <th className="p-4 font-normal">Token</th>
              <th className="p-4 font-normal text-right">Protected</th>
              {full && <th className="p-4 font-normal text-right">Paid</th>}
              {full && <th className="p-4 font-normal text-right">Bought at</th>}
              {full && <th className="p-4 font-normal text-right">Floor</th>}
              {full && <th className="p-4 font-normal text-right">Ends</th>}
              <th className="p-4 font-normal text-right">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.address} className="border-t border-line">
                <td className="p-4">
                  <a className="text-ink hover:underline" href={explorer("address", p.address)} target="_blank" rel="noreferrer">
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
        Anyone can settle a policy once it ends. It settles on the average CoinGecko price over its last hours, and the program
        checks the signed price before it pays.
      </p>
    </div>
  );
}
