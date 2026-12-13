"use client";
import { useMemo } from "react";
import { stopLossReplay } from "@/lib/replay";

/** Cover next to a stop-loss, in plain words, with what a stop-loss would have done on this token. */
export default function StopLoss({ history, tenor, floorPct, symbol, lengthWord }: {
  history: [number, number][]; tenor: number; floorPct: number; symbol: string; lengthWord: string;
}) {
  const r = useMemo(() => stopLossReplay(history, tenor, floorPct / 100), [history, tenor, floorPct]);
  return (
    <section className="card space-y-4">
      <h2 className="text-[19px] font-bold tracking-[-0.01em] text-ink">Why not just set a stop-loss?</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5 rounded-2xl bg-sunk p-4">
          <p className="text-sm font-bold text-ink">A stop-loss</p>
          <p className="text-[14px] leading-snug text-ink-2">
            Sells your {symbol} the moment the price touches your level. If it bounces back, you&apos;ve already sold, so you
            buy back higher or miss it. It costs nothing to set.
          </p>
        </div>
        <div className="space-y-1.5 rounded-2xl bg-accent/15 p-4">
          <p className="text-sm font-bold text-ink">A Parachute cover</p>
          <p className="text-[14px] leading-snug text-ink-2">
            You keep your {symbol}. If it ends the {lengthWord} more than {floorPct}% down, you&apos;re paid in USDC. One bad
            minute can&apos;t set it off, because it settles on a {tenor <= 1 ? "6" : "24"}-hour average. You pay a fee up front.
          </p>
        </div>
      </div>
      {r && r.total > 0 && (
        <p className="text-[14px] leading-snug text-ink-2">
          Over the last <span className="font-semibold text-ink num">{r.total}</span> {r.unit}s, a stop-loss {floorPct}% down would have
          sold you out <span className="font-semibold text-ink num">{r.fired}</span> {r.fired === 1 ? "time" : "times"}.
          {r.fired > 0 && (
            <>
              {" "}In <span className="font-semibold text-ink num">{r.bounced}</span> of those, {symbol} was back above that level by the end.
            </>
          )}
        </p>
      )}
      {r && r.total > 0 && <p className="text-xs text-ink-3">Counted on daily closing prices, so a real stop-loss would fire more often.</p>}
    </section>
  );
}
