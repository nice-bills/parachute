"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import { fmtUsd } from "@/lib/client";
import type { Report, ReportRow } from "@/lib/report";

const FLOORS = [10, 20, 30];
const day = (ms: number) => new Date(ms).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
const fall = (R: number) => `${R < 0 ? "−" : "+"}${Math.abs(R * 100).toFixed(1)}%`;

export default function ReportPage() {
  const [data, setData] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [floor, setFloor] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch("/api/report")
      .then((r) => r.json())
      .then((r) => (r.error ? setErr(r.error) : setData(r)))
      .catch((e) => setErr(e.message));
  }, []);

  const paying = useMemo(() => (data?.rows ?? []).filter((r) => r.pay[floor] > 0), [data, floor]);
  const top = paying.slice(0, 3);
  const shareText = data
    ? `${paying.length} of ${data.rows.length} Solana tokens fell more than ${FLOORS[floor]}% in the week to ${day(data.to)}. ${
        top[0] ? `$1,000 of cover on ${top[0].symbol} would have paid ${fmtUsd(top[0].pay[floor] * 1000, 0)}.` : ""
      }`
    : "";

  async function copy() {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (err) return <p className="text-sm text-bad">{err}</p>;
  if (!data) return <p className="text-sm text-ink-2">Reading the week from CoinGecko…</p>;

  return (
    <div className="space-y-10">
      <section className="space-y-4">
        <p className="text-sm text-ink-2 num">
          {day(data.from)} to {day(data.to)}
        </p>
        <h1 className="max-w-3xl text-[34px] font-display font-extrabold leading-[1.1] tracking-[-0.03em] text-ink md:text-5xl">
          {paying.length} of {data.rows.length} tokens fell more than {FLOORS[floor]}% this week
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-2" role="group" aria-label="Fell more than">
            {FLOORS.map((f, i) => (
              <button
                key={f}
                onClick={() => setFloor(i)}
                aria-pressed={floor === i}
                className={`min-h-11 rounded-full px-4 text-sm num transition-colors ${
                  floor === i ? "bg-ink text-paper" : "border border-line text-ink-2 hover:border-ink/30"
                }`}
              >
                {f}%
              </button>
            ))}
          </div>
          <span className="mx-1 hidden h-6 w-px bg-ink/[0.06] sm:block" aria-hidden="true" />
          <button onClick={copy} className="min-h-11 rounded-full border border-line px-4 text-sm text-ink-2 hover:border-ink/30">
            {copied ? "Link copied" : "Copy link"}
          </button>
          <a
            href={`https://x.com/intent/post?text=${encodeURIComponent(shareText)}`}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 items-center rounded-full border border-line px-4 text-sm text-ink-2 hover:border-ink/30"
          >
            Share on X
          </a>
        </div>
      </section>

      {top.length > 0 && (
        <section className="grid gap-4 md:grid-cols-3">
          {top.map((r) => (
            <Hit key={r.id} r={r} floor={floor} />
          ))}
        </section>
      )}

      <section className="card space-y-1">
        <h2 className="px-1 pb-2 font-medium text-ink">Every token, worst week first</h2>
        <div className="grid grid-cols-[1fr_auto_auto] gap-x-6 px-1 pb-2 text-xs text-ink-3 sm:grid-cols-[1fr_auto_auto_auto]">
          <span>Token</span>
          <span className="text-right">7 days</span>
          <span className="hidden text-right sm:block">Cover cost</span>
          <span className="text-right">Would have paid</span>
        </div>
        {data.rows.map((r) => (
          <Link
            key={r.id}
            href={`/?token=${r.id}&days=7&floor=${FLOORS[floor]}`}
            className="grid min-h-12 grid-cols-[1fr_auto_auto] items-center gap-x-6 rounded-lg px-1 text-sm hover:bg-ink/[0.03] sm:grid-cols-[1fr_auto_auto_auto]"
          >
            <span className="text-ink">{r.symbol}</span>
            <span className={`text-right num ${r.R < 0 ? "text-accent-ink" : "text-ink-2"}`}>{fall(r.R)}</span>
            <span className="hidden text-right text-ink-2 num sm:block">{r.cost[floor] === null ? "none" : fmtUsd(r.cost[floor]! * 1000)}</span>
            <span className={`text-right num ${r.pay[floor] > 0 ? "font-medium text-good" : "text-ink-3"}`}>
              {r.pay[floor] > 0 ? fmtUsd(r.pay[floor] * 1000, 0) : "nothing"}
            </span>
          </Link>
        ))}
      </section>

      <p className="text-xs leading-relaxed text-ink-3">
        For $1,000 of 7-day cover bought on {day(data.from)}, priced only on prices known that day. Uses daily closing prices; a real
        policy settles on the average of its last 24 hours. A new report every week.
      </p>
      <Attribution what="Prices" />
    </div>
  );
}

function Hit({ r, floor }: { r: ReportRow; floor: number }) {
  return (
    <Link
      href={`/?token=${r.id}&days=7&floor=${FLOORS[floor]}`}
      className="card block transition-[transform,border-color] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] hover:-translate-y-0.5 hover:border-line-strong"
    >
      <div className="flex items-baseline justify-between">
        <span className="font-medium text-ink">{r.symbol}</span>
        <span className="text-sm text-accent-ink num">{fall(r.R)}</span>
      </div>
      <div className="my-4 border-t border-dashed border-line-strong" />
      <p className="text-xs text-ink-3">Paid out</p>
      <div className="font-display text-5xl font-extrabold tracking-[-0.03em] leading-none text-good num">{fmtUsd(r.pay[floor] * 1000, 0)}</div>
      <p className="mt-3 text-sm text-ink-2 num">
        on $1,000 of cover that cost {r.cost[floor] === null ? "nothing (none was sold)" : fmtUsd(r.cost[floor]! * 1000)}
      </p>
    </Link>
  );
}
