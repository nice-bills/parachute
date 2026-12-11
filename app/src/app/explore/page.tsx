"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import { fmtPrice, fmtUsd } from "@/lib/client";
import { GROUPS } from "@/lib/universe";
import type { Explore, ExploreRow } from "@/lib/server/explore";

const FLOORS = [10, 20, 30];

function Spark({ v }: { v: number[] }) {
  if (v.length < 2) return null;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const d = v.map((p, i) => `${i ? "L" : "M"}${((i / (v.length - 1)) * 80).toFixed(1)} ${(22 - ((p - lo) / (hi - lo || 1)) * 20).toFixed(1)}`).join(" ");
  const up = v[v.length - 1] >= v[0];
  return (
    <svg width="80" height="24" aria-hidden="true" className="hidden sm:block">
      <path d={d} fill="none" stroke={up ? "#94a3b8" : "#f97316"} strokeWidth={1.5} />
    </svg>
  );
}

export default function ExplorePage() {
  const [data, setData] = useState<Explore | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [floor, setFloor] = useState(0);

  useEffect(() => {
    fetch("/api/explore")
      .then((r) => r.json())
      .then((r) => (r.error ? setErr(r.error) : setData(r)))
      .catch((e) => setErr(e.message));
  }, []);

  const groups = useMemo(() => {
    const listed = (data?.rows ?? []).filter((r) => r.listed);
    return GROUPS.map((g) => ({
      ...g,
      rows: listed.filter((r) => r.group === g.id).sort((a, b) => cost(a, floor) - cost(b, floor)),
    })).filter((g) => g.rows.length);
  }, [data, floor]);
  const hidden = (data?.rows ?? []).filter((r) => !r.listed).length;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight text-white md:text-5xl">What it costs to protect a week.</h1>
        <p className="text-slate-400">7 days of cover on $1,000, for crypto, stocks and gold on Solana. Tap one to protect it.</p>
        <div className="flex gap-2" role="group" aria-label="Pays if it falls more than">
          {FLOORS.map((f, i) => (
            <button
              key={f}
              onClick={() => setFloor(i)}
              aria-pressed={floor === i}
              className={`min-h-11 rounded-full px-4 text-sm num transition-colors ${
                floor === i ? "bg-orange-500 text-white" : "border border-white/10 text-slate-300 hover:border-white/30"
              }`}
            >
              Falls {f}%
            </button>
          ))}
        </div>
      </section>

      {err && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{err}</div>}
      {!data && !err && <div className="text-sm text-slate-400">Loading prices…</div>}

      {groups.map((g) => (
        <section key={g.id} className="space-y-2">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-lg font-semibold text-white">{g.name}</h2>
            <span className="hidden text-xs text-slate-500 sm:block">{g.note}</span>
          </div>
          <div className="card divide-y divide-white/5 p-0">
            {g.rows.map((r) => (
              <Link
                key={r.id}
                href={`/?token=${r.id}&days=7&floor=${FLOORS[floor]}`}
                className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
              >
                {r.image ? <img src={r.image} alt="" className="h-8 w-8 rounded-full" /> : <span className="h-8 w-8 rounded-full bg-white/10" />}
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-white">{r.symbol}</div>
                  <div className="truncate text-xs text-slate-500">
                    {r.name} · {fmtPrice(r.price)}
                  </div>
                </div>
                <Spark v={r.spark} />
                <div className="w-28 text-right">
                  <div className="font-medium text-white num">{r.ok7[floor] ? fmtUsd(r.rate7[floor] * 1000) : "No cover"}</div>
                  <div className="text-xs text-slate-500 num">{floor === 0 ? `paid ${r.paid} of ${r.weeks} wks` : `${Math.round(r.pAny7[floor] * 100)}% chance`}</div>
                </div>
              </Link>
            ))}
          </div>
          <p className="text-xs text-slate-500 sm:hidden">{g.note}</p>
        </section>
      ))}

      {data && (
        <div className="space-y-2 text-xs text-slate-500">
          <p>
            Priced {new Date(data.at).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}. Only
            tokens with over $1M traded a day are listed, so the price they settle on is hard to push around
            {hidden ? ` (${hidden} left out today)` : ""}. &ldquo;Paid&rdquo; counts the past weeks this cover would have paid.
          </p>
          <Attribution what="Prices" />
        </div>
      )}
    </div>
  );
}

function cost(r: ExploreRow, i: number) {
  return r.ok7[i] ? r.rate7[i] : Infinity;
}
