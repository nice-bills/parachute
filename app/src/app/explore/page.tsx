"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import { PageHead, Segmented, Spark, TokenDot } from "@/components/ui";
import { fmtPrice, fmtUsd } from "@/lib/client";
import { GROUPS } from "@/lib/universe";
import type { Explore, ExploreRow } from "@/lib/server/explore";

const FLOORS = [10, 20, 30];
const SHORT: Record<string, string> = { major: "Majors", meme: "Memes", stock: "Stocks", rwa: "Gold" };

/** A wide price line with a soft fill under it, for the top card. */
function WideSpark({ v }: { v: number[] }) {
  if (v.length < 2) return null;
  const W = 300;
  const H = 90;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const pts = v.map((p, i) => [(i / (v.length - 1)) * W, 6 + (1 - (p - lo) / (hi - lo || 1)) * (H - 12)]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const up = v[v.length - 1] >= v[0];
  return (
    <svg aria-hidden viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={`h-24 w-full ${up ? "text-good" : "text-bad"}`}>
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="currentColor" opacity={0.1} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function Change({ c }: { c: number | null }) {
  if (c === null) return null;
  return (
    <span className={`text-xs font-semibold num ${c < 0 ? "text-bad" : "text-good"}`}>
      {c > 0 ? "+" : ""}
      {c.toFixed(1)}%
    </span>
  );
}

export default function ExplorePage() {
  const [data, setData] = useState<Explore | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [floor, setFloor] = useState(0);
  const [group, setGroup] = useState<string>("all");

  useEffect(() => {
    fetch("/api/explore")
      .then((r) => r.json())
      .then((r) => (r.error ? setErr(r.error) : setData(r)))
      .catch((e) => setErr(e.message));
  }, []);

  const listed = useMemo(() => (data?.rows ?? []).filter((r) => r.listed), [data]);
  const rows = useMemo(
    () => listed.filter((r) => group === "all" || r.group === group).sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0)),
    [listed, group],
  );
  // The top card: whatever moved most today, among those that can be covered.
  const hero = useMemo(
    () => [...rows].filter((r) => r.ok7[floor]).sort((a, b) => Math.abs(b.change24h ?? 0) - Math.abs(a.change24h ?? 0))[0],
    [rows, floor],
  );
  const groups = GROUPS.filter((g) => listed.some((r) => r.group === g.id));
  const hidden = (data?.rows ?? []).filter((r) => !r.listed).length;
  const href = (r: ExploreRow) => `/?token=${r.id}&days=7&floor=${FLOORS[floor]}`;

  return (
    <div className="space-y-4">
      <PageHead title="Markets" lede="What it costs to protect $1,000 for a week. Tap one to cover it." />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0" role="group" aria-label="Kind of token">
          {[{ id: "all", label: "All" }, ...groups.map((g) => ({ id: g.id as string, label: SHORT[g.id] ?? g.name }))].map((g) => (
            <button key={g.id} aria-pressed={group === g.id} onClick={() => setGroup(g.id)} className={`chip shrink-0 ${group === g.id ? "seg-on" : ""}`}>
              {g.label}
            </button>
          ))}
        </div>
        <Link
          href="/vix"
          className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-sunk px-3.5 py-2 text-xs font-bold text-ink transition-colors hover:border-accent"
        >
          <span className="h-2 w-2 rounded-full bg-accent" />
          Solana Long-Tail VIX →
        </Link>
      </div>

      {err && <div className="rounded-2xl bg-bad/15 px-4 py-3 text-sm text-bad">{err}</div>}
      {!data && !err && <div className="px-2 text-sm text-ink-2">Loading prices…</div>}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr] lg:items-start">
        {hero && (
          <section className="card space-y-3">
            <div className="flex items-center gap-3">
              <TokenDot src={hero.image} size={44} />
              <div className="min-w-0 flex-1">
                <div className="text-[17px] font-bold text-ink">{hero.symbol}</div>
                <div className="truncate text-xs text-ink-3">Moved most today · {hero.name}</div>
              </div>
              <Change c={hero.change24h} />
            </div>
            <div className="big text-[52px] text-ink md:text-[60px]">{fmtPrice(hero.price)}</div>
            <WideSpark v={hero.spark} />
            <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
              <div>
                <div className="text-xs text-ink-2">A week&apos;s cover on $1,000</div>
                <div className="text-[22px] font-bold text-ink num">{fmtUsd(hero.rate7[floor] * 1000)}</div>
              </div>
              <Link href={href(hero)} className="btn-accent">
                Cover {hero.symbol}
              </Link>
            </div>
          </section>
        )}

        <section className="space-y-3">
          <Segmented
            wide
            label="Pays if it falls more than"
            options={[0, 1, 2] as const}
            value={floor as 0 | 1 | 2}
            onChange={setFloor}
            render={(i) => `Falls ${FLOORS[i]}%`}
          />
          {rows.length > 0 && (
            <div className="card overflow-hidden p-0 md:p-0">
              {rows.map((r) => (
                <Link
                  key={r.id}
                  href={href(r)}
                  className="flex min-h-[68px] items-center gap-3 px-4 py-3 transition-colors hover:bg-sunk active:bg-sunk [&+&]:border-t [&+&]:border-line"
                >
                  <TokenDot src={r.image} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-ink">{r.symbol}</div>
                    <div className="truncate text-xs text-ink-3 num">
                      {r.ok7[floor] ? `Cover ${fmtUsd(r.rate7[floor] * 1000)} a week` : "No cover at this floor"}
                    </div>
                  </div>
                  <Spark points={r.spark} width={60} height={24} />
                  <div className="w-[5.5rem] text-right">
                    <div className="text-[15px] font-semibold text-ink num">{fmtPrice(r.price)}</div>
                    <Change c={r.change24h} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {data && (
        <div className="space-y-2 px-2 text-xs text-ink-3">
          <p>
            Priced {new Date(data.at).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}. Only tokens with
            over $1M traded a day are listed, so the price they settle on is hard to push around{hidden ? ` (${hidden} left out today)` : ""}. Any other
            Solana token can be covered by pasting its address on the Cover page.
          </p>
          <Attribution what="Prices" />
        </div>
      )}
    </div>
  );
}
