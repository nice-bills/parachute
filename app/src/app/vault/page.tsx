"use client";
import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { labelNextPhoneTx } from "@/lib/deeplinkWallet";
import { PublicKey } from "@solana/web3.js";
import { depositIxs, withdrawIxs, sendWith, fmtUsd, fmtPrice, pct, short, explorer } from "@/lib/client";
import Attribution from "@/components/Attribution";
import More from "@/components/More";

type V = {
  program: string; vault: string; usdcMint: string; oracle: string; nav: number; reserved: number; totalShares: number;
  sharePrice: number; maxUtilBps: number; policiesSold: number; premiumsEarned: number; claimsPaid: number;
  index: { mint: string; price: number; ratesBps: number[]; pAnyBps: number[]; updatedAt: number }[];
  week: { premiums: number; payouts: number };
  error?: string;
};
type Pos = { shares: number; value: number; netIn: number; earned: number; since: number | null; error?: string };

export default function Vault() {
  const [v, setV] = useState<V | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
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
      const p = (await fetch(`/api/vault/position?wallet=${publicKey.toBase58()}`).then((r) => r.json())) as Pos;
      setPos(p.error ? null : p);
    } else setPos(null);
  }, [publicKey]);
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
      labelNextPhoneTx(kind === "deposit" ? "Your deposit" : "Your withdrawal");
      const sig = await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), ixs);
      setMsg(`Done. ${sig.slice(0, 8)}…`);
      load();
    } catch (e) {
      const m = (e as Error).message;
      setMsg(m.includes("1770") || m.includes("CapitalLocked") ? "That money backs open cover. You can withdraw it once those policies end." : m);
    }
  }

  if (!v) return <div className="text-ink-2 text-sm">Reading the vault from Solana devnet…</div>;
  if (v.error) return <div className="text-bad text-sm">{v.error}</div>;
  const util = v.nav ? v.reserved / v.nav : 0;
  // What the vault made in the last 7 days: premiums on cover sold, less payouts on cover that ended.
  const weekPrem = v.week.premiums;
  const weekPaid = v.week.payouts;
  const yearly = v.nav ? ((weekPrem - weekPaid) / v.nav) * 52 : 0;
  const free = Math.max(0, v.nav - v.reserved);
  const canTake = pos ? Math.min(pos.value, free) : 0;
  const earned = pos && Math.abs(pos.earned) >= 0.005 ? pos.earned : 0;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-[34px] font-display font-extrabold leading-[1.1] tracking-[-0.03em] text-ink md:text-5xl">Earn what buyers pay</h1>
        <p className="max-w-xl text-ink-2">
          Put test USDC in the vault. Every premium goes in, every payout comes out, and you own your share of both.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-[1.4fr_1fr]">
        <div className="card space-y-6">
          <div>
            <div className="text-xs text-ink-2">In the vault</div>
            <div className="text-5xl font-medium text-ink num">{fmtUsd(v.nav, 0)}</div>
          </div>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-ink-2">Premiums earned</dt>
              <dd className="mt-1 text-lg text-ink num">{fmtUsd(v.premiumsEarned)}</dd>
            </div>
            <div>
              <dt className="text-ink-2">Payouts made</dt>
              <dd className="mt-1 text-lg text-ink num">{fmtUsd(v.claimsPaid)}</dd>
            </div>
          </dl>
          <p className="text-sm text-ink-2">
            Last 7 days: {fmtUsd(weekPrem)} in, {fmtUsd(weekPaid)} out. At that pace a deposit earns about{" "}
            <span className="font-medium text-ink num">{pct(yearly, 2)}</span> a year.
          </p>
          <div className="space-y-2">
            <div className="h-2 overflow-hidden rounded-full bg-ink/[0.04]">
              <div className="h-full bg-accent" style={{ width: `${Math.min(100, (util / (v.maxUtilBps / 10000)) * 100)}%` }} />
            </div>
            <p className="text-xs text-ink-3">
              {pct(util, 1)} is set aside for open cover. New cover stops at {v.maxUtilBps / 100}%.
            </p>
          </div>
        </div>

        <div className="card space-y-4">
          {pos && pos.shares > 0 ? (
            <div className="space-y-1">
              <div className="text-xs text-ink-2">Your share</div>
              <div className="text-3xl font-medium text-ink num">{fmtUsd(pos.value)}</div>
              <p className={`text-sm num ${earned >= 0 ? "text-good" : "text-warn"}`}>
                {earned >= 0 ? "+" : "−"}
                {fmtUsd(Math.abs(earned))} on {fmtUsd(pos.netIn, 0)} put in
                {pos.since ? ` since ${new Date(pos.since * 1000).toLocaleDateString("en", { month: "short", day: "numeric" })}` : ""}
              </p>
            </div>
          ) : (
            <h2 className="font-medium text-ink">Deposit to start earning</h2>
          )}
          <label className="block space-y-1.5">
            <span className="text-xs text-ink-2">Amount in US dollars</span>
            <input
              type="number"
              inputMode="decimal"
              value={amt}
              onChange={(e) => setAmt(Number(e.target.value))}
              className="w-full rounded-xl border border-line-strong bg-paper px-3 py-2.5 text-lg text-ink num"
            />
          </label>
          <div className="flex gap-2">
            <button onClick={() => act("deposit")} disabled={!publicKey} className="min-h-11 flex-1 rounded-xl bg-ink text-sm font-medium text-paper hover:bg-ink/85 transition-[transform,background-color] active:scale-[0.97] disabled:opacity-40">
              Deposit
            </button>
            <button onClick={() => act("withdraw")} disabled={!publicKey || !pos?.shares} className="min-h-11 flex-1 rounded-xl bg-ink/[0.06] text-sm transition-transform active:scale-[0.97] disabled:opacity-40">
              Withdraw
            </button>
          </div>
          {pos && pos.shares > 0 && <p className="text-xs text-ink-3 num">You can take out up to {fmtUsd(canTake)} now. The rest backs open cover.</p>}
          {!publicKey && <p className="text-xs text-ink-3">Connect a wallet to deposit. Test USDC is free at the top of the page.</p>}
          {msg && <div className="text-xs text-ink-2">{msg}</div>}
        </div>
      </div>

      <More label="Vault numbers and Solana addresses">
        <div className="grid gap-8 md:grid-cols-2 text-sm">
          <div className="grid grid-cols-2 gap-y-2 num">
            <span className="text-ink-2">Set aside for open cover</span>
            <span className="text-right">{fmtUsd(v.reserved, 0)}</span>
            <span className="text-ink-2">Policies sold</span>
            <span className="text-right">{v.policiesSold}</span>
            <span className="text-ink-2">Premiums earned</span>
            <span className="text-right">{fmtUsd(v.premiumsEarned)}</span>
            <span className="text-ink-2">Claims paid</span>
            <span className="text-right">{fmtUsd(v.claimsPaid)}</span>
            <span className="text-ink-2">Share price</span>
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
                <span className="text-ink-2">{k}</span>
                <a className="font-mono text-xs hover:underline" href={explorer("address", a)} target="_blank" rel="noreferrer">
                  {short(a)}
                </a>
              </div>
            ))}
          </div>
        </div>
        <p className="mt-4 text-xs text-ink-3">
          Each policy sets aside its largest possible payout when it&apos;s sold, and nobody can withdraw money that backs open
          policies.
        </p>
      </More>

      <More label="Protection index: what cover costs, published onchain">
        <p className="mb-4 max-w-2xl text-sm text-ink-2">
          The cost today to insure each token against a 20% fall, written to Solana so any program can read it, for example a
          lender deciding how much to lend against a token.
        </p>
        <table className="w-full text-sm num">
          <thead className="text-xs text-ink-3">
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
              <tr key={x.mint} className="border-t border-line">
                <td className="py-2">
                  <a className="hover:underline" href={explorer("address", x.mint)} target="_blank" rel="noreferrer">
                    {names[x.mint] ?? short(x.mint)}
                  </a>
                </td>
                <td className="text-right">{x.ratesBps[1] ? pct(x.ratesBps[1] / 10000, 2) : "no cover"}</td>
                <td className="text-right">{x.ratesBps[4] ? pct(x.ratesBps[4] / 10000, 2) : "no cover"}</td>
                <td className="text-right hidden md:table-cell">{pct(x.pAnyBps[4] / 10000, 1)}</td>
                <td className="text-right hidden md:table-cell">{fmtPrice(x.price)}</td>
                <td className="text-right text-ink-3 hidden md:table-cell">{new Date(x.updatedAt * 1000).toLocaleDateString()}</td>
              </tr>
            ))}
            {!v.index.length && (
              <tr>
                <td colSpan={6} className="py-4 text-center text-ink-3">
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
