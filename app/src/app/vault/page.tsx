"use client";
import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { depositIxs, withdrawIxs, sendWith, fmtUsd, fmtPrice, pct, short, explorer } from "@/lib/client";
import { decodeLp, lpPda } from "@/lib/onchain";
import Attribution from "@/components/Attribution";

type V = {
  program: string; vault: string; usdcMint: string; oracle: string; nav: number; reserved: number; totalShares: number;
  sharePrice: number; maxUtilBps: number; policiesSold: number; premiumsEarned: number; claimsPaid: number;
  index: { mint: string; price: number; ratesBps: number[]; pAnyBps: number[]; updatedAt: number }[];
  error?: string;
};

export default function Vault() {
  const [v, setV] = useState<V | null>(null);
  const [shares, setShares] = useState(0n);
  const [amt, setAmt] = useState(100);
  const [msg, setMsg] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();

  const load = useCallback(async () => {
    const r = (await fetch("/api/vault").then((r) => r.json())) as V;
    setV(r);
    if (r.index?.length)
      fetch(`/api/names?mints=${r.index.map((x) => x.mint).join(",")}`)
        .then((x) => x.json())
        .then(setNames)
        .catch(() => undefined);
    if (publicKey) {
      const acc = await connection.getAccountInfo(lpPda(publicKey));
      setShares(acc ? decodeLp(acc.data).shares : 0n);
    }
  }, [connection, publicKey]);
  useEffect(() => {
    load();
  }, [load]);

  async function act(kind: "deposit" | "withdraw") {
    if (!publicKey || !v) return;
    setMsg(kind === "deposit" ? "Approve the deposit in your wallet…" : "Approve the withdrawal in your wallet…");
    try {
      const mint = new PublicKey(v.usdcMint);
      const ixs =
        kind === "deposit"
          ? depositIxs(publicKey, mint, BigInt(Math.round(amt * 1e6)))
          : withdrawIxs(publicKey, mint, BigInt(Math.round((amt / v.sharePrice) * 1e6)));
      const sig = await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), ixs);
      setMsg(`Done. ${sig.slice(0, 8)}…`);
      load();
    } catch (e) {
      const m = (e as Error).message;
      setMsg(m.includes("1770") || m.includes("CapitalLocked") ? "That money backs open cover. You can withdraw it once those policies end." : m);
    }
  }

  if (!v) return <div className="text-slate-400 text-sm">Reading the vault from Solana devnet…</div>;
  if (v.error) return <div className="text-red-300 text-sm">{v.error}</div>;
  const util = v.nav ? v.reserved / v.nav : 0;
  const mine = (Number(shares) / 1e6) * v.sharePrice;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-white">The vault</h1>
        <p className="text-sm text-slate-400 max-w-2xl">
          Depositors put in USDC and earn the premiums. Every policy reserves its largest possible payout the moment it is
          sold, so the vault can always pay, and no one can withdraw money that backs open cover.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        {[
          ["Vault balance", fmtUsd(v.nav, 0)],
          ["Reserved for open cover", `${fmtUsd(v.reserved, 0)} (${pct(util, 1)})`],
          ["Premiums earned", fmtUsd(v.premiumsEarned)],
          ["Claims paid", fmtUsd(v.claimsPaid)],
        ].map(([k, val]) => (
          <div key={k} className="card">
            <div className="text-xs text-slate-500">{k}</div>
            <div className="mt-1 text-xl text-white num">{val}</div>
          </div>
        ))}
      </div>
      <div className="h-2 rounded bg-white/5 overflow-hidden">
        <div className="h-full bg-orange-500" style={{ width: `${Math.min(100, (util / (v.maxUtilBps / 10000)) * 100)}%` }} />
      </div>
      <p className="-mt-6 text-[11px] text-slate-500">
        Cover sold so far against the {v.maxUtilBps / 100}% cap. New cover is refused once reserved payouts reach the cap.
      </p>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="card space-y-3">
          <h2 className="font-semibold text-white">Deposit or withdraw</h2>
          <div className="text-sm text-slate-400 num">
            Your share: {fmtUsd(mine)} · share price {v.sharePrice.toFixed(4)}
          </div>
          <input
            type="number"
            value={amt}
            onChange={(e) => setAmt(Number(e.target.value))}
            className="w-full rounded-lg border border-white/15 bg-[#0b1020] px-3 py-2 text-white num"
          />
          <div className="flex gap-2">
            <button onClick={() => act("deposit")} disabled={!publicKey} className="flex-1 rounded-lg bg-orange-500 py-2 text-sm text-white disabled:opacity-40">
              Deposit
            </button>
            <button onClick={() => act("withdraw")} disabled={!publicKey} className="flex-1 rounded-lg bg-white/10 py-2 text-sm disabled:opacity-40">
              Withdraw
            </button>
          </div>
          {msg && <div className="text-xs text-slate-300">{msg}</div>}
        </div>
        <div className="card text-sm space-y-2">
          <h2 className="font-semibold text-white">Onchain addresses</h2>
          {[
            ["Program", v.program],
            ["Vault (USDC)", v.vault],
            ["Test USDC mint", v.usdcMint],
            ["Price signer", v.oracle],
          ].map(([k, a]) => (
            <div key={k} className="flex justify-between">
              <span className="text-slate-400">{k}</span>
              <a className="font-mono text-xs hover:underline" href={explorer("address", a)} target="_blank" rel="noreferrer">
                {short(a)}
              </a>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2 className="font-semibold text-white">Protection index</h2>
        <p className="mt-1 text-sm text-slate-400 max-w-3xl">
          What it costs today to insure each token against a 20% fall, published onchain so any Solana program can read it,
          for example a lender setting how much it will lend against a token.
        </p>
        <table className="mt-4 w-full text-sm num">
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="text-left font-normal pb-2">Token</th>
              <th className="text-right font-normal pb-2">Price</th>
              <th className="text-right font-normal pb-2">1 day, −20%</th>
              <th className="text-right font-normal pb-2">7 days, −20%</th>
              <th className="text-right font-normal pb-2">Chance of −20% in 7 days</th>
              <th className="text-right font-normal pb-2">Updated</th>
            </tr>
          </thead>
          <tbody>
            {v.index.map((x) => (
              <tr key={x.mint} className="border-t border-white/5">
                <td className="py-2">
                  <a className="hover:underline" href={explorer("address", x.mint)} target="_blank" rel="noreferrer">
                    {names[x.mint] ?? short(x.mint)}
                  </a>
                </td>
                <td className="text-right">{fmtPrice(x.price)}</td>
                <td className="text-right">{x.ratesBps[1] ? pct(x.ratesBps[1] / 10000, 2) : "no cover"}</td>
                <td className="text-right">{x.ratesBps[4] ? pct(x.ratesBps[4] / 10000, 2) : "no cover"}</td>
                <td className="text-right">{pct(x.pAnyBps[4] / 10000, 1)}</td>
                <td className="text-right text-slate-500">{new Date(x.updatedAt * 1000).toLocaleString()}</td>
              </tr>
            ))}
            {!v.index.length && (
              <tr>
                <td colSpan={6} className="py-4 text-center text-slate-500">
                  Not published yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="mt-3">
          <Attribution what="Index prices" />
        </div>
      </div>
    </div>
  );
}
