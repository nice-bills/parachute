"use client";
// The price chart you pick your floor on. The past sits on the left, with every past
// stretch your cover would have paid shaded in. The right part is the cover you're
// about to buy: drag anywhere in it (or the handle, or use the arrow keys) to set the
// floor to any whole percent between the lowest and highest Parachute offers.
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtPrice } from "@/lib/client";
import type { ReplayWindow } from "@/lib/replay";

type Props = {
  history: [number, number][];
  price: number;
  tenor: number;
  floorPct: number; // the selected floor, e.g. 12 for −12%
  min: number;
  max: number;
  onFloor: (pct: number) => void;
  label: string; // label for the selected floor, e.g. "−12% · $27.25"
  windows: ReplayWindow[];
  symbol: string;
};

const PAD_T = 16;
const PAD_B = 24;

export default function FloorChart({ history, price, tenor, floorPct, min, max, onFloor, label, windows, symbol }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  const [h, setH] = useState(300);
  const [hover, setHover] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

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
    const histW = w * (1 - (w < 520 ? 0.36 : 0.24)); // the right part is the cover you're buying
    const lowest = price * (1 - max / 100);
    const ys = pts.map((p) => p[1]).concat([price, lowest]);
    const lo = Math.log(Math.min(...ys) * 0.94);
    const hi = Math.log(Math.max(...ys) * 1.04);
    const x = (t: number) => ((t - t0) / Math.max(t1 - t0, 1)) * histW;
    const y = (p: number) => PAD_T + (1 - (Math.log(p) - lo) / (hi - lo)) * (h - PAD_T - PAD_B);
    const path = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(" ");
    const area = `${path} L${histW.toFixed(1)} ${h - PAD_B} L0 ${h - PAD_B} Z`;
    // Inverse of y: the price at a height on the chart.
    const py = (yy: number) => Math.exp(lo + (1 - (yy - PAD_T) / (h - PAD_T - PAD_B)) * (hi - lo));
    return { x, y, py, histW, path, area, t0, t1 };
  }, [pts, w, h, price, max]);

  /** The floor, in whole percent, at a height on the chart. */
  const pctAt = (yy: number) => Math.min(max, Math.max(min, Math.round((1 - g.py(yy) / price) * 100)));

  function local(e: React.PointerEvent) {
    const r = box.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  }
  function onDown(e: React.PointerEvent) {
    const { px, py } = local(e);
    if (px < g.histW && !(e.target as HTMLElement).closest?.("[data-handle]")) return;
    e.preventDefault();
    setDragging(true);
    box.current?.setPointerCapture?.(e.pointerId);
    onFloor(pctAt(py));
  }
  function onMove(e: React.PointerEvent) {
    const { px, py } = local(e);
    if (dragging) return onFloor(pctAt(py));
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
  }

  const selY = g.y(price * (1 - floorPct / 100));
  // Leave out guide lines the floor handle would sit on top of.
  const guides = [10, 20, 30].filter((f) => f >= min && f <= max && f !== floorPct && Math.abs(g.y(price * (1 - f / 100)) - selY) > 26);
  const [pctPart, pricePart] = label.split(" · ");
  const zoneX = g.histW;
  const nowY = g.y(price);
  const hp = hover !== null ? pts[hover] : null;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between text-xs text-ink-2 num">
        <span>{hp ? `${new Date(hp[0]).toLocaleDateString("en", { month: "short", day: "numeric" })} · ${fmtPrice(hp[1])}` : tenor >= 7 ? "The last year" : "The last 90 days"}</span>
        <span>{dragging ? "Let go to set your floor" : `Your ${tenor === 1 ? "day" : `${tenor} days`}`}</span>
      </div>
      <div
        ref={box}
        className="relative h-[260px] md:h-[320px] select-none"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setHover(null)}
      >
        <svg width={w} height={h} className="absolute inset-0" role="img" aria-label={`${symbol} price history with your floor`}>
          {windows
            .filter((v) => v.pay > 0 && v.start >= g.t0)
            .map((v) => (
              <rect
                key={v.start}
                x={g.x(v.start)}
                width={Math.max(g.x(v.end) - g.x(v.start), 2)}
                y={PAD_T}
                height={h - PAD_T - PAD_B}
                fill="#e5484d"
                fillOpacity={0.1}
              />
            ))}
          <path d={g.area} fill="#2f5bff" fillOpacity={0.06} />
          <path d={g.path} fill="none" stroke="#2f5bff" strokeWidth={2} strokeLinejoin="round" />
          {hp && <circle cx={g.x(hp[0])} cy={g.y(hp[1])} r={3.5} fill="#2f5bff" />}
          <rect x={zoneX} y={PAD_T} width={w - zoneX} height={h - PAD_T - PAD_B} fill="#0d0f14" fillOpacity={0.025} rx={8} />
          <line x1={zoneX} x2={w} y1={nowY} y2={nowY} stroke="#8b90a0" strokeWidth={1} />
          <circle cx={zoneX} cy={nowY} r={4.5} fill="#2f5bff" stroke="#fff" strokeWidth={2} />
          {guides.map((f) => {
            const fy = g.y(price * (1 - f / 100));
            return (
              <g key={f}>
                <line x1={zoneX} x2={w} y1={fy} y2={fy} stroke="#dfe2ea" strokeWidth={1} strokeDasharray="2 4" />
                <text x={zoneX + 6} y={fy - 4} fontSize={11} fill="#8b90a0">
                  −{f}%
                </text>
              </g>
            );
          })}
          <rect x={zoneX} y={selY} width={w - zoneX} height={Math.max(h - PAD_B - selY, 0)} fill="#e5484d" fillOpacity={0.07} />
          <line x1={zoneX} x2={w} y1={selY} y2={selY} stroke="#0d0f14" strokeWidth={2} strokeDasharray="6 5" />
          <text x={4} y={h - 6} fontSize={11} fill="#8b90a0">
            {new Date(g.t0).toLocaleDateString("en", { month: "short", year: "numeric" })}
          </text>
          <text x={zoneX - 4} y={h - 6} fontSize={11} fill="#8b90a0" textAnchor="end">
            today
          </text>
        </svg>
        {/* The cover part takes the drag; touch-action stops the page from scrolling under your finger. */}
        <div
          data-handle
          aria-hidden="true"
          className="absolute top-0 bottom-0 cursor-ns-resize"
          style={{ left: zoneX, right: 0, touchAction: "none" }}
        />
        <div
          data-handle
          role="slider"
          tabIndex={0}
          aria-label="Floor"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={floorPct}
          aria-valuetext={`Pays if ${symbol} falls more than ${floorPct}%`}
          onKeyDown={(e) => {
            const step = e.key === "PageDown" || e.key === "PageUp" ? 5 : 1;
            if (["ArrowDown", "ArrowRight", "PageDown"].includes(e.key)) onFloor(Math.min(floorPct + step, max));
            if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) onFloor(Math.max(floorPct - step, min));
          }}
          className={`absolute flex h-8 -translate-x-1/2 cursor-grab items-center gap-1.5 whitespace-nowrap rounded-full bg-ink px-3 text-[13px] font-semibold text-white md:h-10 md:px-4 md:text-sm shadow-[0_4px_14px_rgb(13_15_20/0.3)] num outline-none focus-visible:ring-2 focus-visible:ring-accent active:cursor-grabbing ${
            dragging ? "scale-105" : "transition-[top,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
          }`}
          // Small and centred in the cover zone, so it never covers the price history. The whole
          // zone takes the drag, so the chip doesn't need to be a big target itself.
          // When the floor sits close under today's price, hang the chip below the floor line so it
          // doesn't cover the price line and today's dot.
          style={{ top: selY - nowY < 34 ? selY + 6 : selY - (w >= 768 ? 20 : 16), left: zoneX + (w - zoneX) / 2, touchAction: "none" }}
        >
          <svg width="10" height="14" viewBox="0 0 10 12" aria-hidden="true">
            <path d="M5 1 L9 5 H1 Z M5 11 L1 7 H9 Z" fill="currentColor" />
          </svg>
          <span>{pctPart}</span>
          {pricePart && <span className="hidden md:inline">· {pricePart}</span>}
        </div>
      </div>
    </div>
  );
}
