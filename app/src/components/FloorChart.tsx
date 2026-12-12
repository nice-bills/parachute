"use client";
// The price chart you set your floor on. The past is on the left, with every past stretch
// your cover would have paid shaded in. The right part is the cover you're about to buy:
// drag the black floor pill (or anywhere in that part, or use the arrow keys) to set the
// floor to any whole percent Parachute offers. The hatched band is what the cover protects,
// and the green tags say what it pays if the price ends that far down.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fmtPrice, fmtUsd } from "@/lib/client";
import type { ReplayWindow } from "@/lib/replay";

type Props = {
  history: [number, number][];
  price: number;
  tenor: number;
  floorPct: number; // the selected floor, e.g. 12 for −12%
  limitPct: number; // where the payout stops growing, e.g. 44 for −44%
  min: number;
  max: number;
  onFloor: (pct: number) => void;
  cover: number;
  windows: ReplayWindow[];
  symbol: string;
};

const PAD_T = 14;
const PAD_B = 22;

export default function FloorChart({ history, price, tenor, floorPct, limitPct, min, max, onFloor, cover, windows, symbol }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const hatchId = useId().replace(/:/g, "");
  const [w, setW] = useState(360);
  const [h, setH] = useState(320);
  const [hover, setHover] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  // Dragging moves the floor by how far your finger travels (a few pixels per percent), not to
  // wherever the finger is, so small moves give small changes even on a short phone chart.
  const start = useRef<{ y: number; pct: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      setW(e.contentRect.width);
      setH(e.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = tenor >= 7 ? 365 : 90;
  const pts = useMemo(() => history.slice(-days), [history, days]);

  const g = useMemo(() => {
    const t0 = pts[0]?.[0] ?? 0;
    const t1 = pts[pts.length - 1]?.[0] ?? 1;
    const histW = w * (1 - (w < 520 ? 0.38 : 0.3)); // the right part is the cover you're buying
    const lowest = price * (1 - Math.min(90, Math.max(limitPct, max + 8)) / 100);
    const ys = pts.map((p) => p[1]).concat([price, lowest]);
    const lo = Math.log(Math.min(...ys) * 0.97);
    const hi = Math.log(Math.max(...ys) * 1.04);
    const x = (t: number) => ((t - t0) / Math.max(t1 - t0, 1)) * histW;
    const y = (p: number) => PAD_T + (1 - (Math.log(p) - lo) / (hi - lo)) * (h - PAD_T - PAD_B);
    const path = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(" ");
    const area = `${path} L${histW.toFixed(1)} ${h - PAD_B} L0 ${h - PAD_B} Z`;
    // Inverse of y: the price at a height on the chart.
    const py = (yy: number) => Math.exp(lo + (1 - (yy - PAD_T) / (h - PAD_T - PAD_B)) * (hi - lo));
    return { x, y, py, histW, path, area, t0, t1 };
  }, [pts, w, h, price, max, limitPct]);

  const PX_PER_PCT = 7;
  const clamp = (p: number) => Math.min(max, Math.max(min, Math.round(p)));

  function local(e: React.PointerEvent) {
    const r = box.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  }
  function onDown(e: React.PointerEvent) {
    const { px, py } = local(e);
    if (px < g.histW && !(e.target as HTMLElement).closest?.("[data-handle]")) return;
    e.preventDefault();
    setDragging(true);
    start.current = { y: py, pct: floorPct };
    box.current?.setPointerCapture?.(e.pointerId);
  }
  function onMove(e: React.PointerEvent) {
    const { px, py } = local(e);
    if (dragging && start.current) {
      const next = clamp(start.current.pct + (py - start.current.y) / PX_PER_PCT);
      if (next !== floorPct) onFloor(next);
      return;
    }
    if (px < g.histW && e.pointerType === "mouse") {
      const t = g.t0 + (px / g.histW) * (g.t1 - g.t0);
      let best = 0;
      pts.forEach((p, i) => {
        if (Math.abs(p[0] - t) < Math.abs(pts[best][0] - t)) best = i;
      });
      setHover(best);
    } else setHover(null);
  }
  function onUp() {
    setDragging(false);
    start.current = null;
  }

  const zoneX = g.histW;
  const nowY = g.y(price);
  const floorPx = price * (1 - floorPct / 100);
  const selY = g.y(floorPx);
  const limY = Math.min(g.y(price * (1 - limitPct / 100)), h - PAD_B);
  const hp = hover !== null ? pts[hover] : null;
  // What the cover pays if the price ends 10 and 20 points below the floor (capped at the limit).
  const ladder = [10, 20]
    .map((d) => floorPct + d)
    .filter((p) => p <= limitPct)
    .map((p) => ({ p, y: g.y(price * (1 - p / 100)), pay: cover * ((Math.min(p, limitPct) - floorPct) / 100) }))
    .filter((r) => r.y < h - PAD_B - 10 && r.y - selY > 40);
  const zoneW = w - zoneX;

  return (
    <div className="space-y-1.5">
      <div
        ref={box}
        className="relative h-[230px] select-none sm:h-[280px] md:h-[340px]"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setHover(null)}
      >
        <svg width={w} height={h} className="absolute inset-0 text-ink" role="img" aria-label={`${symbol} price history with your floor`}>
          <defs>
            <pattern id={hatchId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="7" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.4" />
            </pattern>
          </defs>
          {windows
            .filter((v) => v.pay > 0 && v.start >= g.t0)
            .map((v) => (
              <rect
                key={v.start}
                x={g.x(v.start)}
                width={Math.max(g.x(v.end) - g.x(v.start), 2)}
                y={PAD_T}
                height={h - PAD_T - PAD_B}
                className="fill-bad"
                fillOpacity={0.12}
              />
            ))}
          <path d={g.area} fill="currentColor" fillOpacity={0.05} />
          <path d={g.path} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" />
          {hp && <circle cx={g.x(hp[0])} cy={g.y(hp[1])} r={3.5} fill="currentColor" />}
          {/* The cover you're buying: the hatched band from the floor down to the limit. */}
          <rect x={zoneX} y={selY} width={zoneW} height={Math.max(limY - selY, 0)} fill={`url(#${hatchId})`} />
          <line x1={zoneX} x2={w} y1={limY} y2={limY} stroke="currentColor" strokeOpacity={0.25} strokeWidth={1} />
          <line x1={zoneX} x2={w} y1={nowY} y2={nowY} stroke="currentColor" strokeOpacity={0.25} strokeWidth={1} strokeDasharray="2 4" />
          <line x1={0} x2={w} y1={selY} y2={selY} stroke="currentColor" strokeWidth={1.6} strokeDasharray="5 5" />
          <circle cx={zoneX} cy={nowY} r={9} className="fill-good" fillOpacity={0.18} />
          <circle cx={zoneX} cy={nowY} r={4.5} fill="currentColor" stroke="var(--color-surface)" strokeWidth={2} />
          <text x={4} y={h - 5} fontSize={11} className="fill-ink-3">
            {new Date(g.t0).toLocaleDateString("en", { month: "short", year: "numeric" })}
          </text>
          <text x={zoneX} y={h - 5} fontSize={11} className="fill-ink-3" textAnchor="middle">
            now
          </text>
          <text x={w - 2} y={h - 5} fontSize={11} className="fill-ink-3" textAnchor="end">
            {tenor === 1 ? "+1 day" : `+${tenor} days`}
          </text>
        </svg>

        {/* Today's price, next to the dot */}
        <span
          className="pointer-events-none absolute -translate-x-full whitespace-nowrap rounded-full bg-paper px-2 py-0.5 text-[11px] font-semibold text-ink-2 shadow-[0_1px_3px_rgb(0_0_0/0.08)] num"
          style={{ left: zoneX - 10, top: Math.max(0, nowY - 26) }}
        >
          {hp ? `${new Date(hp[0]).toLocaleDateString("en", { month: "short", day: "numeric" })} · ${fmtPrice(hp[1])}` : `Now ${fmtPrice(price)}`}
        </span>

        {/* What it pays further down */}
        {ladder.map((r) => (
          <span
            key={r.p}
            className="pointer-events-none absolute flex -translate-y-1/2 items-center justify-between gap-2 rounded-xl bg-[#cfe3d2] px-2.5 py-1.5 text-[11px] font-semibold text-[#1f5c3d] num"
            style={{ left: zoneX + 8, right: 8, top: r.y }}
          >
            <span>−{r.p}%</span>
            <span className="text-[14px] font-extrabold">+{fmtUsd(r.pay, 0)}</span>
          </span>
        ))}

        {/* The cover part takes the drag; touch-action stops the page from scrolling under your finger. */}
        <div data-handle aria-hidden="true" className="absolute top-0 bottom-0 cursor-ns-resize" style={{ left: zoneX, right: 0, touchAction: "none" }} />
        <div
          data-handle
          role="slider"
          tabIndex={0}
          aria-label="Floor"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={floorPct}
          aria-valuetext={`Pays if ${symbol} ends more than ${floorPct}% down, below ${fmtPrice(floorPx)}`}
          onKeyDown={(e) => {
            const step = e.key === "PageDown" || e.key === "PageUp" ? 5 : 1;
            if (["ArrowDown", "ArrowRight", "PageDown"].includes(e.key)) onFloor(Math.min(floorPct + step, max));
            if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) onFloor(Math.max(floorPct - step, min));
          }}
          className={`dark-panel absolute flex h-11 -translate-y-1/2 cursor-grab items-center gap-2 whitespace-nowrap rounded-full pl-3 pr-4 text-[13px] font-semibold before:absolute before:-inset-3 before:content-[''] shadow-[0_6px_18px_rgb(0_0_0/0.3)] num outline-none focus-visible:ring-2 focus-visible:ring-green active:cursor-grabbing ${
            dragging ? "scale-105" : "transition-[top,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
          }`}
          style={{ top: selY, right: 6, touchAction: "none" }}
        >
          <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true" className="text-ink-2">
            {[2, 7, 12].map((cy) => (
              <g key={cy}>
                <circle cx="2.5" cy={cy} r="1.3" fill="currentColor" />
                <circle cx="7.5" cy={cy} r="1.3" fill="currentColor" />
              </g>
            ))}
          </svg>
          <span>Floor {fmtPrice(floorPx)}</span>
        </div>
      </div>
      <p className="text-center text-xs text-ink-3">{dragging ? "Let go to set your floor" : "Drag anywhere on the right side, or use the slider below"}</p>
    </div>
  );
}
