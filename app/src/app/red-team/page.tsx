"use client";
import { useEffect, useState } from "react";
import { explorer } from "@/lib/client";
import { FLOOR_MIN } from "@/lib/pricing";
import More from "@/components/More";
import { PageHead, Segmented } from "@/components/ui";

type Attack = {
  name: string;
  how: string;
  expect: string;
  got: string;
  refused: boolean | null;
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
  async function load(fresh = false): Promise<R> {
    const live = (await fetch(fresh ? "/api/redteam?fresh=1" : "/api/redteam", { cache: "no-store" })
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
      setR(await load(true));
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
  const needed = FLOOR_MIN; // smallest floor is 5% below the start price

  const refused = r && !r.error ? r.results.filter((x) => x.refused === true).length : 0;
  const tried = r && !r.error ? r.results.filter((x) => x.refused !== null).length : 0;
  const skipped = r && !r.error ? r.results.length - tried : 0;

  return (
    <div className="space-y-8">
      <PageHead
        title="Can anyone rob the vault?"
        lede="We tried to cheat quotes, rob the vault and take other people's covers, loans and cover tokens, against the live program on devnet. Nothing is spent."
      />

      {r?.error && (
        <div className="rounded-2xl bg-bad/[0.08] px-4 py-3 text-sm text-bad">
          Couldn&apos;t reach devnet: {r.error}
        </div>
      )}
      {!r && busy && (
        <div className="text-ink-2 text-sm">
          Running the attacks on devnet…
        </div>
      )}

      {r && !r.error && (
        <>
          <section className="card flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="font-display text-[48px] font-extrabold leading-none tracking-[-0.04em] text-good num md:text-[56px]">
                {refused} of {tried}
              </div>
              <div className="text-ink-2">
                attacks refused by the program
              </div>
              {skipped > 0 && (
                <div className="text-xs text-ink-3 mt-1">
                  {skipped} more didn&apos;t run: there was nothing on devnet to aim them at just now.
                </div>
              )}
            </div>
            <button
              onClick={run}
              disabled={busy}
              className="btn-quiet bg-paper"
            >
              {busy ? "Running…" : "Run them again"}
            </button>
          </section>

          {r.recorded && (
            <p className="text-xs text-warn">
              Showing the last live run on devnet, from{" "}
              {new Date(r.at).toUTCString()}. This server has no price signer
              key to repeat it.
            </p>
          )}

          <section className="space-y-2">
            <p className="text-xs text-ink-3">
              Tap an attack to see what it tried and the program&apos;s answer.
            </p>
            {r.results.map((a, i) => (
              <div key={a.name} className="card !p-0 overflow-hidden">
                <button
                  className="w-full text-left flex items-center gap-3 px-4 py-3"
                  aria-expanded={open === i}
                  onClick={() => setOpen(open === i ? null : i)}
                >
                  <span
                    className={`text-lg ${a.refused === null ? "text-ink-3" : a.refused ? "text-good" : "text-bad"}`}
                  >
                    {a.refused === null ? "–" : a.refused ? "✓" : "✗"}
                  </span>
                  <span className="flex-1 text-ink text-sm">{a.name}</span>
                  <span className="text-ink-3 text-xs">
                    {open === i ? "Hide" : "Details"}
                  </span>
                </button>
                {open === i && (
                  <div className="px-4 pb-4 space-y-2 text-xs">
                    <p className="text-ink-2">{a.how}</p>
                    <p>
                      <span className="text-ink-3">Program said </span>
                      <span
                        className={`font-mono ${a.refused === null ? "text-ink-3" : a.refused ? "text-good" : "text-bad"}`}
                      >
                        {a.got}
                      </span>
                      <span className="text-ink-3">
                        {" "}
                        (expected {a.expect})
                      </span>
                    </p>
                    <pre className="overflow-x-auto rounded-xl bg-paper p-3 text-[11px] leading-relaxed text-ink-2">
                      {a.logs.join("\n")}
                    </pre>
                  </div>
                )}
              </div>
            ))}
            <p className="text-xs text-ink-3">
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
          <p className="text-sm text-ink-2 max-w-3xl">
            Policies settle on the average CoinGecko price over the last {win}{" "}
            hours before expiry, not on one print. CoinGecko&apos;s price is
            itself a volume-weighted blend across many exchanges and pools, so a
            dump on one pool moves it less than shown here. Try it:
          </p>
          <div className="grid md:grid-cols-3 gap-4 text-sm">
            <div className="space-y-1.5">
              <span className="text-xs text-ink-2">Policy length</span>
              <Segmented
                wide
                label="Policy length"
                options={[1, 7] as const}
                value={tenor}
                onChange={(t) => {
                  setTenor(t);
                  setHours((cur) => Math.min(cur, t === 1 ? 6 : 24));
                }}
                render={(t) => (t === 1 ? "1 day · 6h average" : "7 days · 24h average")}
              />
            </div>
            <label className="space-y-1">
              <span className="text-ink-2 text-xs">
                How far you push the price down: {dump}%
              </span>
              <input
                type="range"
                min={10}
                max={90}
                value={dump}
                onChange={(e) => setDump(Number(e.target.value))}
                className="w-full accent-accent"
              />
            </label>
            <label className="space-y-1">
              <span className="text-ink-2 text-xs">
                How long you hold it there: {h} h
              </span>
              <input
                type="range"
                min={1}
                max={win}
                value={h}
                onChange={(e) => setHours(Number(e.target.value))}
                className="w-full accent-accent"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p className="text-sm text-ink-2">
              Settlement price moves{" "}
              <span className="num font-display text-[28px] font-extrabold tracking-[-0.03em] text-ink">
                {move.toFixed(1)}%
              </span>
            </p>
            <p
              className={`text-sm ${move >= needed ? "text-warn" : "text-good"}`}
            >
              {move >= needed
                ? `That reaches the shallowest floor, but you'd have held a ${dump}% crash for ${h} hours, buying back everything others sell into it.`
                : `Not enough to reach even the shallowest floor (${needed}% down). The attack pays nothing.`}
            </p>
          </div>
          <p className="text-xs text-ink-3">
            On top of that, cover per token is capped at 0.2% of its 24-hour
            trading volume, so the most an attacker could win is small next to
            the cost of moving the whole market.
          </p>
        </div>
      </More>
    </div>
  );
}
