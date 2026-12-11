"use client";
import { useEffect, useState } from "react";
import { explorer } from "@/lib/client";
import More from "@/components/More";

type Attack = {
  name: string;
  how: string;
  expect: string;
  got: string;
  refused: boolean;
  logs: string[];
};
type R = {
  program: string;
  at: string;
  results: Attack[];
  error?: string;
  recorded?: boolean;
};

export default function RedTeam() {
  const [r, setR] = useState<R | null>(null);
  const [busy, setBusy] = useState(true);
  const [open, setOpen] = useState<number | null>(null);
  const [dump, setDump] = useState(50);
  const [hours, setHours] = useState(1);
  const [tenor, setTenor] = useState<1 | 7>(1);

  // Live run needs the price signer's key on the server. Without it, show the last
  // recorded run (public/redteam-last.json), clearly marked as recorded.
  async function load(): Promise<R> {
    const live = (await fetch("/api/redteam")
      .then((x) => x.json())
      .catch((e) => ({ error: String(e) }))) as R;
    if (!live.error) return live;
    const saved = (await fetch("/redteam-last.json")
      .then((x) => x.json())
      .catch(() => null)) as R | null;
    return saved ? { ...saved, recorded: true } : live;
  }
  async function run() {
    setBusy(true);
    setR(null);
    try {
      setR(await load());
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    load()
      .then(setR)
      .finally(() => setBusy(false));
  }, []);

  const win = tenor === 1 ? 6 : 24;
  const h = Math.min(hours, win);
  const move = (dump * h) / win;
  const needed = 10; // smallest floor is 10% below the start price

  const refused = r && !r.error ? r.results.filter((x) => x.refused).length : 0;

  return (
    <div className="space-y-8">
      <section className="max-w-2xl space-y-3">
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-white">
          Can anyone rob the vault?
        </h1>
        <p className="text-lg text-slate-400">
          We tried nine ways against the live program on devnet. Nothing is
          spent.
        </p>
      </section>

      {r?.error && (
        <div className="card text-red-300 text-sm">
          Couldn&apos;t reach devnet: {r.error}
        </div>
      )}
      {!r && busy && (
        <div className="text-slate-400 text-sm">
          Running the attacks on devnet…
        </div>
      )}

      {r && !r.error && (
        <>
          <section className="card flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-5xl font-semibold text-emerald-400 num">
                {refused} of {r.results.length}
              </div>
              <div className="text-slate-300">
                attacks refused by the program
              </div>
            </div>
            <button
              onClick={run}
              disabled={busy}
              className="rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 px-4 py-2 text-sm font-medium text-black"
            >
              {busy ? "Running…" : "Run them again"}
            </button>
          </section>

          {r.recorded && (
            <p className="text-xs text-amber-300">
              Showing the last live run on devnet, from{" "}
              {new Date(r.at).toUTCString()}. This server has no price signer
              key to repeat it.
            </p>
          )}

          <section className="space-y-2">
            <p className="text-xs text-slate-500">
              Tap an attack to see what it tried and the program&apos;s answer.
            </p>
            {r.results.map((a, i) => (
              <div key={a.name} className="card !p-0 overflow-hidden">
                <button
                  className="w-full text-left flex items-center gap-3 px-4 py-3"
                  onClick={() => setOpen(open === i ? null : i)}
                >
                  <span
                    className={`text-lg ${a.refused ? "text-emerald-400" : "text-red-400"}`}
                  >
                    {a.refused ? "✓" : "✗"}
                  </span>
                  <span className="flex-1 text-white text-sm">{a.name}</span>
                  <span className="text-slate-500 text-xs">
                    {open === i ? "Hide" : "Details"}
                  </span>
                </button>
                {open === i && (
                  <div className="px-4 pb-4 space-y-2 text-xs">
                    <p className="text-slate-300">{a.how}</p>
                    <p>
                      <span className="text-slate-500">Program said </span>
                      <span
                        className={`font-mono ${a.refused ? "text-emerald-300" : "text-red-300"}`}
                      >
                        {a.got}
                      </span>
                      <span className="text-slate-500">
                        {" "}
                        (expected {a.expect})
                      </span>
                    </p>
                    <pre className="text-[11px] leading-relaxed text-slate-400 bg-black/30 rounded-lg p-3 overflow-x-auto">
                      {a.logs.join("\n")}
                    </pre>
                  </div>
                )}
              </div>
            ))}
            <p className="text-xs text-slate-500">
              Each one is a real transaction against program{" "}
              <a
                className="underline"
                href={explorer("address", r.program)}
                target="_blank"
                rel="noreferrer"
              >
                {r.program.slice(0, 6)}…
              </a>
              , simulated by a devnet node.
            </p>
          </section>
        </>
      )}

      <More label="What about crashing the price on purpose?">
        <div className="space-y-4">
          <p className="text-sm text-slate-300 max-w-3xl">
            Policies settle on the average CoinGecko price over the last {win}{" "}
            hours before expiry, not on one print. CoinGecko&apos;s price is
            itself a volume-weighted blend across many exchanges and pools, so a
            dump on one pool moves it less than shown here. Try it:
          </p>
          <div className="grid md:grid-cols-3 gap-4 text-sm">
            <label className="space-y-1">
              <span className="text-slate-400 text-xs">Policy length</span>
              <select
                value={tenor}
                onChange={(e) => setTenor(Number(e.target.value) as 1 | 7)}
                className="w-full rounded-lg bg-black/30 border border-white/10 px-3 py-2"
              >
                <option value={1}>1 day (6-hour average)</option>
                <option value={7}>7 days (24-hour average)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 text-xs">
                How far you push the price down: {dump}%
              </span>
              <input
                type="range"
                min={10}
                max={90}
                value={dump}
                onChange={(e) => setDump(Number(e.target.value))}
                className="w-full"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 text-xs">
                How long you hold it there: {hours} h
              </span>
              <input
                type="range"
                min={1}
                max={24}
                value={hours}
                onChange={(e) => setHours(Number(e.target.value))}
                className="w-full"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p className="text-sm text-slate-300">
              Settlement price moves{" "}
              <span className="num text-2xl font-semibold text-white">
                {move.toFixed(1)}%
              </span>
            </p>
            <p
              className={`text-sm ${move >= needed ? "text-amber-300" : "text-emerald-300"}`}
            >
              {move >= needed
                ? `That reaches the shallowest floor, but you'd have held a ${dump}% crash for ${h} hours, buying back everything others sell into it.`
                : `Not enough to reach even the shallowest floor (${needed}% down). The attack pays nothing.`}
            </p>
          </div>
          <p className="text-xs text-slate-500">
            On top of that, cover per token is capped at 0.2% of its 24-hour
            trading volume, so the most an attacker could win is small next to
            the cost of moving the whole market.
          </p>
        </div>
      </More>
    </div>
  );
}
