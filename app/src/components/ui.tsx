// Shared pieces of the Clean money app look, so every page reads the same:
// a big bold title with a calm line under it, grey cards, one blue action,
// and a sunk segmented switch for choices.
import { ReactNode } from "react";

export function PageHead({ eyebrow, title, lede, children }: { eyebrow?: ReactNode; title: ReactNode; lede?: ReactNode; children?: ReactNode }) {
  return (
    <header className="space-y-3">
      {eyebrow && <p className="text-sm font-medium text-ink-2 num">{eyebrow}</p>}
      <h1 className="max-w-3xl font-display text-[32px] font-extrabold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[40px] md:text-[52px]">{title}</h1>
      {lede && <p className="max-w-2xl text-[16px] leading-relaxed text-ink-2 md:text-[17px]">{lede}</p>}
      {children && <div className="pt-2">{children}</div>}
    </header>
  );
}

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
    <div role="group" aria-label={label} className={`${wide ? "flex" : "inline-flex"} max-w-full gap-0.5 overflow-x-auto rounded-2xl bg-sunk p-1`}>
      {options.map((o) => (
        <button
          key={String(o)}
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={`min-h-10 shrink-0 rounded-xl px-4 text-sm font-semibold num transition-[background-color,color,box-shadow] duration-150 ${wide ? "flex-1" : ""} ${
            value === o ? "bg-paper text-ink shadow-[0_1px_4px_rgb(13_15_20/0.12)]" : "text-ink-2 hover:text-ink"
          }`}
        >
          {render ? render(o) : o}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-2xl bg-paper p-4">
      <div className="text-[13px] text-ink-2">{label}</div>
      <div className={`mt-1 font-display text-[22px] font-extrabold leading-tight tracking-[-0.02em] num ${tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink"}`}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-xs text-ink-3 num">{sub}</div>}
    </div>
  );
}

export function Pill({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "good" | "bad" | "accent" }) {
  const c = {
    plain: "bg-sunk text-ink-2",
    good: "bg-good/[0.1] text-good",
    bad: "bg-bad/[0.1] text-bad",
    accent: "bg-accent/[0.1] text-accent-ink",
  }[tone];
  return <span className={`inline-flex min-h-7 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold num ${c}`}>{children}</span>;
}

export function TokenDot({ src }: { src?: string | null }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-full bg-sunk" />
  ) : (
    <span className="h-9 w-9 shrink-0 rounded-full bg-sunk" />
  );
}
