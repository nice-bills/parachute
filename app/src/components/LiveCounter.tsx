"use client";
// What has happened on Parachute so far, read from the chain and refreshed every 30 seconds.
import { useEffect, useState } from "react";
import Link from "next/link";
import { fmtUsd } from "@/lib/client";

type Stats = { covers: number; wallets: number; paidOut: number; payouts: number; loans: number; lent: number; error?: string };
type VixPill = { headline: number; regime: string; error?: string };

export default function LiveCounter({ className = "" }: { className?: string }) {
  const [s, setS] = useState<Stats | null>(null);
  const [vix, setVix] = useState<VixPill | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/stats")
        .then((r) => r.json())
        .then((d: Stats) => live && !d.error && setS(d))
        .catch(() => {});
    load();
    fetch("/api/vix")
      .then((r) => r.json())
      .then((d: VixPill) => live && !d.error && typeof d.headline === "number" && setVix(d))
      .catch(() => {});
    const t = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  const cells: [string, string][] = s
    ? [
        [s.covers.toLocaleString("en-US"), s.covers === 1 ? "cover bought" : "covers bought"],
        [s.wallets.toLocaleString("en-US"), s.wallets === 1 ? "wallet" : "wallets"],
        [fmtUsd(s.paidOut, 0), "paid out"],
        [s.loans.toLocaleString("en-US"), s.loans === 1 ? "loan" : "loans"],
      ]
    : [["–", "covers bought"], ["–", "wallets"], ["–", "paid out"], ["–", "loans"]];
  return (
    <section aria-label="Parachute so far" className={`rounded-[28px] bg-sunk p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60 motion-reduce:hidden" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
          </span>
          Live on Solana devnet
        </p>
        <Link
          href="/vix"
          className="inline-flex items-center gap-1.5 rounded-full bg-paper px-3 py-1 text-xs font-bold text-ink transition-colors hover:text-accent num"
        >
          <span>Solana LT-VIX</span>
          {vix && <span className="text-accent">{vix.headline.toFixed(1)}</span>}
          <span className="text-ink-3">→</span>
        </Link>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cells.map(([v, label]) => (
          <div key={label} className="rounded-2xl bg-paper px-3 py-2.5">
            <div className="font-display text-[26px] font-extrabold leading-tight tracking-[-0.03em] text-ink num">{v}</div>
            <div className="text-[13px] text-ink-2">{label}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
