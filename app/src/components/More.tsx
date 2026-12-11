import type { ReactNode } from "react";

// A tucked-away section: closed by default, one tap to open.
export default function More({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <details className={`group rounded-2xl border border-white/10 bg-white/[0.02] ${className}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm text-zinc-300 hover:text-white">
        {label}
        <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-zinc-500 transition-transform duration-150 group-open:rotate-180">
          <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </summary>
      <div className="border-t border-white/10 px-5 py-5">{children}</div>
    </details>
  );
}
