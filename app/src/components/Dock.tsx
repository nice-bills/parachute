"use client";
// A page's buy bar on a phone: it goes into the dock at the bottom of the screen, on top of
// the tabs, as one piece. On a computer it isn't shown (the page shows its own buy box).
import { ReactNode, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const noop = () => () => {};
export default function Dock({ children }: { children: ReactNode }) {
  // The slot exists only in the browser, after the first render.
  const slot = useSyncExternalStore(noop, () => document.getElementById("dock-slot"), () => null);
  if (!slot) return null;
  return createPortal(<div className="mb-1.5 space-y-1.5 border-b border-line px-1 pb-2 pt-1 lg:hidden">{children}</div>, slot);
}
