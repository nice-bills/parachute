"use client";
import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { labelNextPhoneTx } from "@/lib/deeplinkWallet";
import { PublicKey } from "@solana/web3.js";
import { depositIxs, withdrawIxs, sendWith, walletFunds, fmtUsd, fmtPrice, pct, short, explorer } from "@/lib/client";
import Attribution from "@/components/Attribution";
import More from "@/components/More";
import { PageHead, Stat } from "@/components/ui";
import LiveCounter from "@/components/LiveCounter";
import { useConnectSheet } from "@/components/WalletConnect";

type V = {
  program: string; vault: string; usdcMint: string; oracle: string; nav: number; cash?: number; reserved: number; totalShares: number;
  sharePrice: number; maxUtilBps: number; policiesSold: number; premiumsEarned: number; claimsPaid: number;
  index: { mint: string; price: number; ratesBps: number[]; pAnyBps: number[]; updatedAt: number }[];
  week: { premiums: number; payouts: number };
  error?: string;
};
type Pos = { shares: number; value: number; netIn: number; earned: number; since: number | null; error?: string };

export default function Vault() {
  const [v, setV] = useState<V | null>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [amtText, setAmtText] = useState("100");
  const amt = Number(amtText.replace(/,/g, "")) || 0;
  const [busy, setBusy] = useState<"deposit" | "withdraw" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { open: openConnect } = useConnectSheet();
  const [funds, setFunds] = useState<{ sol: number; usdc: number } | null>(null);
  const [fauceting, setFauceting] = useState(false);
  const mint = v?.usdcMint;
  const loadFunds = useCallback(async () => {
    if (!publicKey || !mint) return setFunds(null);
    setFunds(await walletFunds(connection, publicKey, new PublicKey(mint)).catch(() => null));
  }, [connection, publicKey, mint]);
  useEffect(() => {
    loadFunds();
  }, [loadFunds]);
  async function getTestFunds() {
    if (!publicKey) return;
    setFauceting(true);
    try {
      const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58() }) }).then((r) => r.json());
      if (r.error) throw new Error(r.error);
      await new Promise((ok) => setTimeout(ok, 1500));
      await loadFunds();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setFauceting(false);
    }
  }

  const load = useCallback(async (fresh = false) => {
    const r = (await fetch(fresh ? "/api/vault?fresh=1" : "/api/vault", { cache: "no-store" }).then((r) => r.json())) as V;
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
    if (!publicKey || !v || busy || !(amt > 0)) return;
    setBusy(kind);
    setMsg(kind === "deposit" ? "Approve the deposit in your wallet…" : "Approve the withdrawal in your wallet…");
    try {
      const mint = new PublicKey(v.usdcMint);
      const ixs =
        kind === "deposit"
          ? depositIxs(publicKey, mint, BigInt(Math.round(amt * 1e6)))
          : withdrawIxs(publicKey, mint, BigInt(Math.round((amt / v.sharePrice) * 1e6)));
      labelNextPhoneTx(kind === "deposit" ? "Your deposit" : "Your withdrawal");
      await sendWith(connection, publicKey, (tx, c) => sendTransaction(tx, c), ixs);
      setMsg(kind === "deposit" ? "Deposited. Your share is updated above." : "Withdrawn to your wallet.");
      load(true);
      loadFunds();
    } catch (e) {
      const m = (e as Error).message;
      setMsg(m.includes("1770") || m.includes("CapitalLocked") ? "That money backs open cover. You can withdraw it once those policies end." : m);
    } finally {
      setBusy(null);
    }
  }

  if (!v) {
    return (
      <div className="space-y-8" aria-busy="true" aria-label="Loading vault">
        <PageHead
          eyebrow="The vault"
          title="Earn what buyers pay"
          lede="Put test USDC in the vault. Every premium goes in, every payout comes out, and you own your share of both."
        />
        <div className="grid gap-5 md:grid-cols-[1.35fr_1fr]">
          <section className="card space-y-5 animate-pulse">
            <div className="space-y-3">
              <div className="h-3.5 w-24 rounded-full bg-sunk" />
              <div className="h-12 w-44 rounded-2xl bg-sunk md:h-14" />
              <div className="h-4 w-64 max-w-full rounded-full bg-sunk" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="h-24 rounded-3xl bg-paper" />
              <div className="h-24 rounded-3xl bg-paper" />
            </div>
            <div className="space-y-2">
              <div className="h-3.5 w-36 rounded-full bg-sunk" />
              <div className="h-2.5 w-full rounded-full bg-sunk" />
            </div>
          </section>
          <section className="card space-y-4 animate-pulse">
            <div className="space-y-2">
              <div className="h-6 w-48 rounded-full bg-sunk" />
              <div className="h-4 w-60 max-w-full rounded-full bg-sunk" />
            </div>
            <div className="h-14 rounded-2xl bg-paper" />
            <div className="flex gap-1.5">
              <div className="h-9 flex-1 rounded-full bg-paper" />
              <div className="h-9 flex-1 rounded-full bg-paper" />
              <div className="h-9 flex-1 rounded-full bg-paper" />
            </div>
            <div className="h-12 rounded-full bg-sunk" />
          </section>
        </div>
      </div>
    );
  }
  if (v.error) return <div className="text-bad text-sm">{v.error}</div>;
  const util = v.nav ? v.reserved / v.nav : 0;
  // What the vault made in the last 7 days: premiums on cover sold, less payouts on cover that ended.
  const weekPrem = v.week.premiums;
  const weekPaid = v.week.payouts;
  const yearly = v.nav ? ((weekPrem - weekPaid) / v.nav) * 52 : 0;
  const cash = v.cash ?? v.nav;
  const free = Math.max(0, cash - v.reserved);
  const canTake = pos ? Math.min(pos.value, free) : 0;
  const earned = pos && Math.abs(pos.earned) >= 0.005 ? pos.earned : 0;

  const capPct = Math.min(100, (util / (v.maxUtilBps / 10000)) * 100);
  const quick = [100, 500, 1000];

  return (
    <div className="space-y-8">
      <PageHead
        eyebrow="The vault"
        title="Earn what buyers pay"
        lede="Put test USDC in the vault. Every premium goes in, every payout comes out, and you own your share of both."
      />
      <LiveCounter />

      <div className="grid gap-5 md:grid-cols-[1.35fr_1fr]">
        <section className="card space-y-5">
          <div>
            <div className="text-[13px] text-ink-2">In the vault</div>
            <div className="font-display text-[44px] font-extrabold leading-none tracking-[-0.04em] text-ink num md:text-[56px]">{fmtUsd(v.nav, 0)}</div>
            <p className="mt-2 text-sm text-ink-2">
              At last week&apos;s pace a deposit earns about <span className={`font-semibold num ${yearly < 0 ? "text-bad" : "text-good"}`}>{pct(yearly, 2)}</span> a year.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <Stat label="Premiums in" value={fmtUsd(v.premiumsEarned)} sub={`${fmtUsd(weekPrem)} this week`} />
            <Stat label="Claims, sell-backs & loans" value={fmtUsd(v.claimsPaid)} sub={`${fmtUsd(weekPaid)} in settled claims this week`} />
          </div>
          <div className="space-y-2">
            <div className="flex items-baseline justify-between text-[13px]">
              <span className="text-ink-2">Backing open cover</span>
              <span className="font-semibold text-ink num">{pct(util, 1)}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-sunk">
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.max(capPct, util > 0 ? 2 : 0)}%` }} />
            </div>
            <p className="text-xs text-ink-3">New cover stops once {v.maxUtilBps / 100}% of the vault is set aside, so there is always money to pay out.</p>
          </div>
        </section>

        <section className="card space-y-4">
          {pos && pos.shares > 0 ? (
            <div>
              <div className="text-[13px] text-ink-2">Your share</div>
              <div className="font-display text-[34px] font-extrabold leading-none tracking-[-0.03em] text-ink num">{fmtUsd(pos.value)}</div>
              <p className={`mt-1.5 text-sm num ${earned >= 0 ? "text-good" : "text-warn"}`}>
                {earned >= 0 ? "+" : "−"}
                {fmtUsd(Math.abs(earned))} on {fmtUsd(pos.netIn, 0)} put in
                {pos.since ? ` since ${new Date(pos.since * 1000).toLocaleDateString("en", { month: "short", day: "numeric" })}` : ""}
              </p>
            </div>
          ) : (
            <div>
              <h2 className="font-display text-[22px] font-extrabold tracking-[-0.02em] text-ink">Deposit to start earning</h2>
              <p className="mt-1 text-sm text-ink-2">Take it out any time, apart from what backs open cover.</p>
            </div>
          )}
          <label className="flex min-h-14 items-center gap-1 rounded-2xl bg-paper px-4 focus-within:shadow-[inset_0_0_0_2px_rgb(31_122_77/0.55)]">
            <span className="font-display text-2xl font-extrabold text-ink-3">$</span>
            <input
              aria-label="Amount in US dollars"
              inputMode="decimal"
              value={amtText}
              onFocus={(e) => {
                const el = e.currentTarget;
                requestAnimationFrame(() => el.setSelectionRange(0, el.value.length));
              }}
              onChange={(e) => {
                const cleaned = e.target.value.replace(/[^0-9.]/g, "");
                const parts = cleaned.split(".");
                setAmtText(parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : cleaned);
              }}
              className="w-full min-w-0 bg-transparent font-display text-2xl font-extrabold text-ink outline-none num"
            />
          </label>
          <div className="flex gap-1.5">
            {quick.map((q) => (
              <button
                key={q}
                onClick={() => setAmtText(String(q))}
                className={`min-h-9 flex-1 rounded-full text-[13px] font-semibold num transition-colors ${amt === q ? "bg-ink text-paper" : "bg-paper text-ink-2 hover:text-ink"}`}
              >
                {fmtUsd(q, 0)}
              </button>
            ))}
            {pos && pos.shares > 0 && (
              <button
                onClick={() => setAmtText(String(Math.floor(canTake * 100) / 100))}
                className="min-h-9 flex-1 rounded-full bg-paper text-[13px] font-semibold text-ink-2 hover:text-ink"
              >
                All free
              </button>
            )}
          </div>
          {publicKey ? (
            <div className="flex gap-2">
              <button onClick={() => act("deposit")} disabled={!!busy || !(amt > 0)} className="btn-accent flex-1">
                {busy === "deposit" ? "Depositing…" : "Deposit"}
              </button>
              <button onClick={() => act("withdraw")} disabled={!!busy || !pos?.shares || !(amt > 0)} className="btn-quiet flex-1 bg-paper">
                {busy === "withdraw" ? "Withdrawing…" : "Withdraw"}
              </button>
            </div>
          ) : (
            <button onClick={openConnect} className="btn-accent w-full">
              Connect a wallet
            </button>
          )}
          {funds && publicKey && (
            <div className="flex items-center justify-between gap-3 text-[13px] text-ink-2 num">
              <span>Wallet: {fmtUsd(funds.usdc)} test USDC</span>
              {funds.usdc < amt && (
                <button onClick={getTestFunds} disabled={fauceting} className="font-semibold text-accent disabled:opacity-50">
                  {fauceting ? "Sending…" : "Get test USDC"}
                </button>
              )}
            </div>
          )}
          {pos && pos.shares > 0 && <p className="text-xs text-ink-3 num">You can take out up to {fmtUsd(canTake)} now. The rest backs open cover.</p>}
          {msg && <p className="text-[13px] leading-snug text-ink-2">{msg}</p>}
        </section>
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
            <span className="text-ink-2">Claims, sell-backs &amp; loan write-offs</span>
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
