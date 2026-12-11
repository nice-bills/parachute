import type { ReactNode } from "react";

// A tucked-away section: closed by default, one tap to open.
export default function More({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <details className={`group rounded-2xl border border-white/10 bg-white/[0.02] ${className}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-sm text-slate-300 hover:text-white">
        {label}
        <span className="text-slate-500 transition group-open:rotate-180">⌄</span>
      </summary>
      <div className="border-t border-white/10 px-5 py-5">{children}</div>
    </details>
  );
}
