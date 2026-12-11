"use client";
import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { depositIxs, withdrawIxs, sendWith, fmtUsd, fmtPrice, pct, short, explorer } from "@/lib/client";
import { decodeLp, lpPda } from "@/lib/onchain";
import Attribution from "@/components/Attribution";
import More from "@/components/More";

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
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-white">The vault</h1>
        <p className="max-w-xl text-slate-400">Depositors fund the payouts and earn what buyers pay.</p>
      </div>

      <div className="grid gap-6 md:grid-cols-[1.4fr_1fr]">
        <div className="card space-y-5">
          <div>
            <div className="text-xs text-slate-400">In the vault</div>
            <div className="text-5xl font-semibold text-white num">{fmtUsd(v.nav, 0)}</div>
            <div className="mt-1 text-sm text-slate-400">test USDC on Solana devnet</div>
          </div>
          <div className="space-y-2">
            <div className="h-2.5 rounded-full bg-white/5 overflow-hidden">
              <div className="h-full bg-orange-500" style={{ width: `${Math.min(100, (util / (v.maxUtilBps / 10000)) * 100)}%` }} />
            </div>
            <p className="text-sm text-slate-400">
              {pct(util, 1)} is set aside for open policies. New cover stops at {v.maxUtilBps / 100}%.
            </p>
          </div>
        </div>

        <div className="card space-y-3">
          <h2 className="font-medium text-white">Deposit or withdraw</h2>
          {publicKey && <div className="text-sm text-slate-400 num">Your share: {fmtUsd(mine)}</div>}
          <input
            type="number"
            value={amt}
            onChange={(e) => setAmt(Number(e.target.value))}
            className="w-full rounded-lg border border-white/15 bg-[#0b1020] px-3 py-2.5 text-lg text-white num"
          />
          <div className="flex gap-2">
            <button onClick={() => act("deposit")} disabled={!publicKey} className="flex-1 rounded-lg bg-orange-500 py-2.5 text-sm text-white disabled:opacity-40">
              Deposit
            </button>
            <button onClick={() => act("withdraw")} disabled={!publicKey} className="flex-1 rounded-lg bg-white/10 py-2.5 text-sm disabled:opacity-40">
              Withdraw
            </button>
          </div>
          {!publicKey && <p className="text-xs text-slate-500">Connect a wallet to deposit.</p>}
          {msg && <div className="text-xs text-slate-300">{msg}</div>}
        </div>
      </div>

      <More label="Vault numbers and Solana addresses">
        <div className="grid gap-8 md:grid-cols-2 text-sm">
          <div className="grid grid-cols-2 gap-y-2 num">
            <span className="text-slate-400">Set aside for open cover</span>
            <span className="text-right">{fmtUsd(v.reserved, 0)}</span>
            <span className="text-slate-400">Policies sold</span>
            <span className="text-right">{v.policiesSold}</span>
            <span className="text-slate-400">Premiums earned</span>
            <span className="text-right">{fmtUsd(v.premiumsEarned)}</span>
            <span className="text-slate-400">Claims paid</span>
            <span className="text-right">{fmtUsd(v.claimsPaid)}</span>
            <span className="text-slate-400">Share price</span>
            <span className="text-right">{v.sharePrice.toFixed(4)}</span>
          </div>
          <div className="space-y-2">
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
        <p className="mt-4 text-xs text-slate-500">
          Each policy sets aside its largest possible payout when it&apos;s sold, and nobody can withdraw money that backs open
          policies.
        </p>
      </More>

      <More label="Protection index: what cover costs, published onchain">
        <p className="mb-4 max-w-2xl text-sm text-slate-400">
          The cost today to insure each token against a 20% fall, written to Solana so any program can read it, for example a
          lender deciding how much to lend against a token.
        </p>
        <table className="w-full text-sm num">
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="text-left font-normal pb-2">Token</th>
              <th className="text-right font-normal pb-2">1 day</th>
              <th className="text-right font-normal pb-2">7 days</th>
              <th className="text-right font-normal pb-2 hidden md:table-cell">Chance of −20% in 7 days</th>
              <th className="text-right font-normal pb-2 hidden md:table-cell">Price</th>
              <th className="text-right font-normal pb-2 hidden md:table-cell">Updated</th>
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
                <td className="text-right">{x.ratesBps[1] ? pct(x.ratesBps[1] / 10000, 2) : "no cover"}</td>
                <td className="text-right">{x.ratesBps[4] ? pct(x.ratesBps[4] / 10000, 2) : "no cover"}</td>
                <td className="text-right hidden md:table-cell">{pct(x.pAnyBps[4] / 10000, 1)}</td>
                <td className="text-right hidden md:table-cell">{fmtPrice(x.price)}</td>
                <td className="text-right text-slate-500 hidden md:table-cell">{new Date(x.updatedAt * 1000).toLocaleDateString()}</td>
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
      </More>
    </div>
  );
}
