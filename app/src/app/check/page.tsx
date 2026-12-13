"use client";
// The free crash-risk check: paste a token, see how risky it is to hold this week, in plain
// words, and what a floor under it would cost. No wallet needed. /check?q=<address> opens filled in.
import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHead, Pill, TokenDot } from "@/components/ui";
import { fmtPrice, fmtUsd } from "@/lib/client";

type Report = {
  coin: { id: string; symbol: string; name: string; image: string; mint: string | null; price: number; change24h: number | null };
  level: "Low" | "Medium" | "High" | "Very high";
  summary: string;
  days: number;
  drops: { pct: number; chance: number }[];
  worst: { pct: number; endedOn: number } | null;
  signs: { good: boolean; text: string }[];
  floor: { coverUsd: number; floorPct: number; days: number; costUsd: number; upToUsd: number } | null;
  noFloor: string | null;
  basedOn: string;
  error?: string;
};

const TONE = { Low: "good", Medium: "plain", High: "accent", "Very high": "bad" } as const;
const chance = (p: number) => (p < 0.01 ? "under 1%" : `${Math.round(p * 100)}%`);
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export default function Check() {
  const [q, setQ] = useState("");
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (text: string) => {
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    setErr(null);
    setR(null);
    window.history.replaceState(null, "", `/check?q=${encodeURIComponent(t)}`);
    const res = (await fetch(`/api/risk?q=${encodeURIComponent(t)}`)
      .then((x) => x.json())
      .catch(() => ({ error: "Couldn't reach the prices right now. Try again in a moment." }))) as Report;
    setBusy(false);
    if (res.error) return setErr(res.error);
    setR(res);
  }, []);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("q");
    if (p) {
      setQ(p);
      run(p);
    }
  }, [run]);

  function submit(e: FormEvent) {
    e.preventDefault();
    run(q);
  }

  const period = r?.days === 1 ? "a day" : "a week";

  return (
    <div className="space-y-4">
      <PageHead
        eyebrow="Free crash-risk check"
        title="How risky is this token to hold?"
        lede="Paste a Solana token's address, or type its name. You'll see how often it has crashed, the warning signs, and what a floor under it would cost. No wallet needed."
      />

      <form onSubmit={submit} className="card space-y-3">
        <label htmlFor="q" className="block text-sm text-ink-2">
          Token address or name
        </label>
        <input
          id="q"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. BONK, or paste an address"
          className="field w-full"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
        />
        <button type="submit" disabled={busy || !q.trim()} className="btn-accent min-h-11 w-full">
          {busy ? "Checking…" : "Check it"}
        </button>
      </form>

      {err && (
        <p role="status" className="card py-4 text-sm text-bad">
          {err}
        </p>
      )}

      {r && (
        <>
          <section className="card space-y-3">
            <div className="flex items-center gap-3">
              <TokenDot src={r.coin.image} />
              <div className="min-w-0 flex-1">
                <p className="text-[17px] font-bold text-ink">{r.coin.name}</p>
                <p className="text-sm text-ink-2 num">
                  {r.coin.symbol} · {fmtPrice(r.coin.price)}
                  {r.coin.change24h !== null ? ` · ${r.coin.change24h >= 0 ? "+" : ""}${r.coin.change24h.toFixed(1)}% today` : ""}
                </p>
              </div>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t border-line pt-3">
              <span className="text-sm text-ink-2">Crash risk</span>
              <Pill tone={TONE[r.level]}>{r.level}</Pill>
            </div>
            <p className="text-[15px] leading-relaxed text-ink">{r.summary}</p>
          </section>

          {r.drops.length > 0 && (
            <section className="card space-y-2">
              <h2 className="text-[17px] font-bold text-ink">Chance it ends {period} lower by more than</h2>
              <div className="grid grid-cols-3 gap-2 text-center">
                {r.drops.map((d) => (
                  <div key={d.pct} className="rounded-2xl bg-sunk p-3">
                    <div className="text-sm text-ink-2">{d.pct}%</div>
                    <div className="big text-[30px] text-ink num">{chance(d.chance)}</div>
                  </div>
                ))}
              </div>
              {r.worst && (
                <p className="text-sm text-ink-2">
                  Its worst {r.days === 1 ? "day" : "week"} in the prices we have: down <span className="num font-semibold text-ink">{r.worst.pct}%</span>, ending{" "}
                  {day(r.worst.endedOn)}.
                </p>
              )}
            </section>
          )}

          {r.signs.length > 0 && (
            <section className="card space-y-2">
              <h2 className="text-[17px] font-bold text-ink">What we checked</h2>
              <ul className="space-y-2">
                {r.signs.map((s) => (
                  <li key={s.text} className="flex gap-2 text-[15px] leading-snug text-ink">
                    <span aria-hidden className={s.good ? "text-accent" : "text-bad"}>
                      {s.good ? "✓" : "!"}
                    </span>
                    <span>
                      <span className="sr-only">{s.good ? "Good: " : "Warning: "}</span>
                      {s.text}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card space-y-3">
            <h2 className="text-[17px] font-bold text-ink">A floor under it</h2>
            {r.floor ? (
              <>
                <p className="text-[15px] leading-relaxed text-ink">
                  For <span className="num font-semibold">{fmtUsd(r.floor.coverUsd, 0)}</span> of {r.coin.symbol}, a {r.floor.floorPct}% floor for {r.floor.days === 1 ? "1 day" : `${r.floor.days} days`} costs{" "}
                  <span className="num font-semibold">{fmtUsd(r.floor.costUsd)}</span>. If it ends more than {r.floor.floorPct}% lower, you get up to{" "}
                  <span className="num font-semibold text-accent">{fmtUsd(r.floor.upToUsd, 0)}</span> back.
                </p>
                <Link href={`/?token=${encodeURIComponent(r.coin.mint ?? r.coin.id)}&days=${r.floor.days}&floor=${r.floor.floorPct}&cover=${r.floor.coverUsd}`} className="btn-accent min-h-11 w-full">
                  Get this floor
                </Link>
                <Link href="/back" className="btn-quiet min-h-11 w-full">
                  Run this token? Pay for your buyers&apos; floors
                </Link>
              </>
            ) : (
              <p className="text-[15px] leading-relaxed text-ink">Parachute won&apos;t sell a floor on it. {r.noFloor}</p>
            )}
          </section>

          <p className="px-2 text-xs text-ink-3">
            Based on {r.basedOn}. Past moves don&apos;t promise future ones. This is a guide, not financial advice.
          </p>
        </>
      )}
    </div>
  );
}
