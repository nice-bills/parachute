// Shared pieces of the look, so every page reads the same: a title in light type on the
// black ground, cream cards with very big numbers, pill switches, and one green action.
import { ReactNode } from "react";

export function PageHead({ eyebrow, title, lede, children }: { eyebrow?: ReactNode; title: ReactNode; lede?: ReactNode; children?: ReactNode }) {
  return (
    <header className="space-y-2.5 px-2 pt-2 pb-1">
      {eyebrow && <p className="text-sm font-medium text-ink-2 num">{eyebrow}</p>}
      <h1 className="max-w-3xl font-display text-[30px] font-extrabold leading-[1.05] tracking-[-0.04em] text-ink sm:text-[40px] md:text-[52px]">{title}</h1>
      {lede && <p className="max-w-2xl text-[15px] leading-relaxed text-ink-2 md:text-[17px]">{lede}</p>}
      {children && <div className="pt-2">{children}</div>}
    </header>
  );
}

/** A pill switch: dark on the black ground, light inside a card. The picked one is a cream pill. */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  render,
  wide,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  render?: (v: T) => ReactNode;
  wide?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className={`${wide ? "flex" : "inline-flex"} max-w-full gap-0.5 overflow-x-auto rounded-full bg-sunk p-1`}>
      {options.map((o) => (
        <button
          key={String(o)}
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={`min-h-10 shrink-0 rounded-full font-semibold num transition-[background-color,color,box-shadow] duration-150 ${
            wide ? "flex-1 px-2.5 text-xs sm:px-4 sm:text-sm" : "px-3.5 text-sm sm:px-4"
          } ${value === o ? "seg-on" : "text-ink-2 hover:text-ink"}`}
        >
          {render ? render(o) : o}
        </button>
      ))}
    </div>
  );
}

/** A number tile. Always cream, so it reads the same on the black ground and inside a card. */
export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="light rounded-3xl bg-paper p-4">
      <div className="text-[13px] text-ink-2">{label}</div>
      <div className={`mt-1 font-display text-[24px] font-extrabold leading-tight tracking-[-0.03em] num ${tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink"}`}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-xs text-ink-3 num">{sub}</div>}
    </div>
  );
}

export function Pill({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "good" | "bad" | "accent" }) {
  const c = {
    plain: "bg-sunk text-ink-2",
    good: "bg-good/[0.14] text-good",
    bad: "bg-bad/[0.14] text-bad",
    accent: "bg-accent/[0.14] text-accent-ink",
  }[tone];
  return <span className={`inline-flex min-h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold num ${c}`}>{children}</span>;
}

export function TokenDot({ src, size = 36 }: { src?: string | null; size?: number }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} style={{ width: size, height: size }} className="shrink-0 rounded-full bg-sunk" />
  ) : (
    <span style={{ width: size, height: size }} className="shrink-0 rounded-full bg-sunk" />
  );
}

/** A tiny price line for a list row, green when it ended higher than it began, red when lower. */
export function Spark({ points, width = 72, height = 26 }: { points: number[]; width?: number; height?: number }) {
  if (points.length < 2) return <span style={{ width, height }} className="inline-block" />;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const d = points
    .map((p, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * width).toFixed(1)} ${(2 + (1 - (p - lo) / (hi - lo || 1)) * (height - 4)).toFixed(1)}`)
    .join(" ");
  const up = points[points.length - 1] >= points[0];
  return (
    <svg aria-hidden width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={up ? "text-good" : "text-bad"}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Slide to confirm: drag the round knob to the end (or press Enter or Space on it) to act.
 * Stops a buy from going through on a stray tap.
 */
export { default as SlideToConfirm } from "./SlideToConfirm";
