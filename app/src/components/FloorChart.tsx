"use client";
// The price chart you pick your floor on. The past sits on the left, with every past
// week your cover would have paid shaded in. The right part is the cover you're about
// to buy: drag the floor line (or tap, or use the arrow keys) and it snaps to −10%,
// −20% or −30%.
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtPrice } from "@/lib/client";
import type { ReplayWindow } from "@/lib/replay";

type Props = {
  history: [number, number][];
  price: number;
  tenor: 1 | 7;
  floors: number[]; // floor drops, e.g. [0.1, 0.2, 0.3]
  layer: number;
  onLayer: (i: number) => void;
  label: string; // label for the selected floor, e.g. "−10% · $27.25"
  windows: ReplayWindow[];
  symbol: string;
};

const PAD_T = 16;
const PAD_B = 24;

export default function FloorChart({ history, price, tenor, floors, layer, onLayer, label, windows, symbol }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  const [h, setH] = useState(300);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef(false);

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

  const days = tenor === 7 ? 365 : 90;
  const pts = useMemo(() => history.slice(-days), [history, days]);

  const g = useMemo(() => {
    const t0 = pts[0]?.[0] ?? 0;
    const t1 = pts[pts.length - 1]?.[0] ?? 1;
    const histW = w * (1 - (w < 520 ? 0.36 : 0.24)); // the right part is the cover you're buying
    const lowest = price * (1 - Math.max(...floors));
    const ys = pts.map((p) => p[1]).concat([price, lowest]);
    const lo = Math.log(Math.min(...ys) * 0.94);
    const hi = Math.log(Math.max(...ys) * 1.04);
    const x = (t: number) => ((t - t0) / Math.max(t1 - t0, 1)) * histW;
    const y = (p: number) => PAD_T + (1 - (Math.log(p) - lo) / (hi - lo)) * (h - PAD_T - PAD_B);
    const path = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(" ");
    const area = `${path} L${histW.toFixed(1)} ${h - PAD_B} L0 ${h - PAD_B} Z`;
    return { x, y, histW, path, area, t0, t1 };
  }, [pts, w, h, price, floors]);

  const floorYs = floors.map((d) => g.y(price * (1 - d)));
  const nearest = (py: number) =>
    floorYs.reduce((best, fy, i) => (Math.abs(fy - py) < Math.abs(floorYs[best] - py) ? i : best), 0);

  function local(e: React.PointerEvent) {
    const r = box.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  }
  function onDown(e: React.PointerEvent) {
    const { px, py } = local(e);
    if (px < g.histW && !(e.target as HTMLElement).closest?.("[data-handle]")) return;
    drag.current = true;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    onLayer(nearest(py));
  }
  function onMove(e: React.PointerEvent) {
    const { px, py } = local(e);
    if (drag.current) return onLayer(nearest(py));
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
    drag.current = false;
  }

  const selY = floorYs[layer];
  const zoneX = g.histW;
  const nowY = g.y(price);
  const hp = hover !== null ? pts[hover] : null;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between text-xs text-ink-2 num">
        <span>{hp ? `${new Date(hp[0]).toLocaleDateString("en", { month: "short", day: "numeric" })} · ${fmtPrice(hp[1])}` : tenor === 7 ? "The last year" : "The last 90 days"}</span>
        <span>Your {tenor === 7 ? "7 days" : "day"}</span>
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
                fill="#e5560f"
                fillOpacity={0.16}
              />
            ))}
          <path d={g.area} fill="#1d1b18" fillOpacity={0.04} />
          <path d={g.path} fill="none" stroke="#1d1b18" strokeWidth={1.5} strokeLinejoin="round" />
          {hp && <circle cx={g.x(hp[0])} cy={g.y(hp[1])} r={3.5} fill="#1d1b18" />}
          <rect x={zoneX} y={PAD_T} width={w - zoneX} height={h - PAD_T - PAD_B} fill="#e5560f" fillOpacity={0.05} rx={8} />
          <line x1={zoneX} x2={w} y1={nowY} y2={nowY} stroke="#8a847a" strokeWidth={1} />
          <circle cx={zoneX} cy={nowY} r={4} fill="#1d1b18" />
          {floorYs.map((fy, i) => (
            <g key={i}>
              <line
                x1={zoneX}
                x2={w}
                y1={fy}
                y2={fy}
                stroke={i === layer ? "#e5560f" : "#b8b2a7"}
                strokeWidth={i === layer ? 2 : 1}
                strokeDasharray="5 5"
              />
              {i !== layer && (
                <text x={w - 6} y={fy - 4} textAnchor="end" fontSize={11} fill="#8a847a">
                  −{Math.round(floors[i] * 100)}%
                </text>
              )}
            </g>
          ))}
          <text x={4} y={h - 6} fontSize={11} fill="#8a847a">
            {new Date(g.t0).toLocaleDateString("en", { month: "short", year: "numeric" })}
          </text>
          <text x={zoneX - 4} y={h - 6} fontSize={11} fill="#8a847a" textAnchor="end">
            today
          </text>
        </svg>
        <div
          data-handle
          role="slider"
          tabIndex={0}
          aria-label="Floor"
          aria-valuemin={Math.round(floors[0] * 100)}
          aria-valuemax={Math.round(floors[floors.length - 1] * 100)}
          aria-valuenow={Math.round(floors[layer] * 100)}
          aria-valuetext={`Pays if ${symbol} falls more than ${Math.round(floors[layer] * 100)}%`}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowRight") onLayer(Math.min(layer + 1, floors.length - 1));
            if (e.key === "ArrowUp" || e.key === "ArrowLeft") onLayer(Math.max(layer - 1, 0));
          }}
          className="absolute flex h-9 cursor-grab items-center gap-1.5 whitespace-nowrap rounded-full bg-accent px-3 text-xs font-medium text-white shadow-[0_2px_8px_rgb(29_27_24/0.18)] num outline-none transition-[top] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] focus-visible:ring-2 focus-visible:ring-ink active:cursor-grabbing"
          style={{ top: selY - 18, right: 8 }}
        >
          <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
            <path d="M5 1 L9 5 H1 Z M5 11 L1 7 H9 Z" fill="currentColor" />
          </svg>
          {label}
        </div>
      </div>
    </div>
  );
}
