"use client";
// Slide to confirm: drag the round knob to the far end to act. Pressing Enter or Space on the
// knob does the same, so it works from a keyboard or a screen reader too.
import { ReactNode, useRef, useState } from "react";

export default function SlideToConfirm({
  label,
  right,
  onConfirm,
  disabled,
  busy,
}: {
  label: ReactNode;
  right?: ReactNode;
  onConfirm: () => void;
  disabled?: boolean;
  busy?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const [drag, setDrag] = useState<{ start: number; max: number } | null>(null);
  const KNOB = 46;
  const PAD = 5;

  function down(e: React.PointerEvent) {
    if (disabled || busy) return;
    const w = track.current?.getBoundingClientRect().width ?? 300;
    setDrag({ start: e.clientX - x, max: w - KNOB - PAD * 2 });
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }
  function move(e: React.PointerEvent) {
    if (!drag) return;
    setX(Math.max(0, Math.min(drag.max, e.clientX - drag.start)));
  }
  function up() {
    if (!drag) return;
    const done = x >= drag.max * 0.9;
    setDrag(null);
    setX(0);
    if (done) onConfirm();
  }
  const max = drag?.max ?? 1;
  const progress = drag ? x / max : 0;

  return (
    <div
      ref={track}
      className={`light relative flex h-14 w-full min-w-0 items-center overflow-hidden rounded-full bg-surface select-none ${disabled ? "opacity-50" : ""}`}
      style={{ touchAction: "none" }}
    >
      <div
        aria-hidden
        className="absolute inset-y-0 left-0 rounded-full bg-green/15"
        style={{ width: drag ? x + KNOB + PAD * 2 : 0, transition: drag ? "none" : "width 200ms cubic-bezier(0.23,1,0.32,1)" }}
      />
      <button
        type="button"
        disabled={disabled || !!busy}
        aria-label={typeof label === "string" ? label : "Slide to confirm"}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={(e) => {
          // A click with no drag (keyboard, or a screen reader's double tap) confirms.
          if (e.detail === 0) onConfirm();
        }}
        className="relative z-10 ml-[5px] flex h-[46px] w-[46px] shrink-0 cursor-grab items-center justify-center rounded-full bg-green text-white shadow-[0_4px_12px_rgb(31_122_77/0.35)] active:cursor-grabbing disabled:cursor-default"
        style={{ transform: `translateX(${x}px)`, transition: drag ? "none" : "transform 220ms cubic-bezier(0.23,1,0.32,1)" }}
      >
        {busy ? (
          <svg width="20" height="20" viewBox="0 0 24 24" className="animate-spin" aria-hidden>
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
            <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          </svg>
        ) : (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        )}
      </button>
      <span
        className="pointer-events-none min-w-0 flex-1 truncate pl-4 pr-2 text-[16px] font-semibold text-ink-2"
        style={{ opacity: 1 - progress * 1.4 }}
      >
        {busy ?? label}
      </span>
      {right && <span className="pointer-events-none shrink-0 pr-5 font-display text-[18px] font-extrabold tracking-[-0.02em] text-ink num">{right}</span>}
    </div>
  );
}
