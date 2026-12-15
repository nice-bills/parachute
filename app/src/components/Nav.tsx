"use client";
// The top bar on black, and on phones one dark dock pinned to the bottom of the screen:
// the page's buy bar (if it has one) sits on top of four tabs and a More button, in one piece,
// and the page pads its bottom by the dock's height so nothing ever hides under it.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { ConnectButton } from "./WalletConnect";

const I = ({ d }: { d: ReactNode }) => (
  <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);

/** The main places: the phone tab bar shows these four, the desktop top bar shows all six. */
const TABS: [string, string, ReactNode, boolean][] = [
  ["/", "Cover", <I key="c" d={<><path d="M3.5 11a8.5 6.5 0 0 1 17 0Z" /><path d="M4 11l8 9 8-9M12 11v9" /></>} />, true],
  ["/buy", "Buy", <I key="s" d={<><path d="M7 7h11l-3-3M17 17H6l3 3" /></>} />, true],
  ["/borrow", "Borrow", <I key="b" d={<><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2c-.5-.8-1.5-1.3-2.8-1.3-1.6 0-2.8.8-2.8 2s1.2 1.7 2.8 2.1 2.8.9 2.8 2.1-1.2 2-2.8 2c-1.3 0-2.4-.5-2.9-1.4M12 6.3v1.6M12 16.1v1.6" /></>} />, true],
  ["/policies", "Covers", <I key="p" d={<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8.5h6M9 12h6M9 15.5h3" /></>} />, true],
  ["/wallet", "Wallet", null, false],
  ["/vault", "Vault", null, false],
];
/** Everything else, behind More. */
const MORE: [string, string, string][] = [
  ["/vix", "Long-Tail VIX", "Solana fear & crash-cost index"],
  ["/wallet", "Wallet", "Cover everything you hold"],
  ["/check", "Crash-risk check", "How risky is a token? Free, no wallet"],
  ["/back", "Free floors", "Teams pay for their buyers' floors"],
  ["/vault", "Vault", "Put in USDC, earn the premiums"],
  ["/explore", "Markets", "Every token and its floor prices"],
  ["/report", "This week", "What crashed and what paid"],
  ["/proof", "Proof", "36,057 past floors, checked"],
  ["/red-team", "Try to cheat it", "Every attack refused"],
];

const DESKTOP_TABS = new Set(TABS.map(([href]) => href));
const DESKTOP_MORE = MORE.filter(([href]) => !DESKTOP_TABS.has(href));

export default function Nav() {
  const path = usePathname();
  const { publicKey } = useWallet();
  const [msg, setMsg] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const desktopMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (desktopMenuRef.current && desktopMenuRef.current.offsetParent !== null && !desktopMenuRef.current.contains(e.target as Node)) {
        setMenu(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menu]);

  // Tell the page how tall the dock is, so its bottom padding always clears it.
  useEffect(() => {
    const el = dock.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--dock-h", `${Math.ceil(window.innerHeight - el.getBoundingClientRect().top)}px`);
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener("resize", set);
    set();
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", set);
    };
  }, []);

  async function faucet() {
    if (!publicKey) return setMsg("Connect a wallet first.");
    setMsg("Minting 1,000 test USDC…");
    const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58() }) }).then((r) => r.json());
    setMsg(r.error ? r.error : `Sent 1,000 test USDC${r.sol ? " and 0.02 test SOL for fees" : ""}.`);
    setTimeout(() => setMsg(null), 6000);
  }
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const moreOn = MORE.some(([h]) => on(h));

  const renderMoreList = (items: typeof MORE) => (
    <>
      {items.map(([href, label, sub]) => (
        <Link
          key={href}
          href={href}
          onClick={() => setMenu(false)}
          className={`flex min-h-14 flex-col justify-center rounded-2xl px-4 py-2 ${on(href) ? "bg-sunk" : "hover:bg-sunk"}`}
        >
          <span className="text-[15px] font-semibold text-ink">{label}</span>
          <span className="text-xs text-ink-2">{sub}</span>
        </Link>
      ))}
      <button
        onClick={() => {
          faucet();
          setMenu(false);
        }}
        className="mt-1 min-h-12 w-full rounded-2xl bg-sunk px-4 py-3 text-left text-[15px] font-semibold text-ink"
      >
        Get test USDC
      </button>
    </>
  );

  return (
    <>
      <header className="sticky top-0 z-30 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 md:gap-6 md:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-2 whitespace-nowrap text-[19px] font-extrabold tracking-[-0.03em] text-ink">
            <svg aria-hidden width="22" height="22" viewBox="0 0 20 20" fill="none" className="shrink-0">
              <path d="M2 9a8 6 0 0 1 16 0Z" fill="currentColor" />
              <path d="M2.5 9 10 17l7.5-8M10 9v8" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
            </svg>
            Parachute
            <span className="ml-0.5 rounded-full bg-sunk px-2 py-0.5 text-[11px] font-semibold tracking-normal text-ink-2">Devnet</span>
          </Link>
          <nav className="hidden gap-1 rounded-full bg-sunk p-1 text-sm lg:flex">
            {TABS.map(([href, label]) => (
              <Link
                key={href}
                href={href}
                className={`whitespace-nowrap rounded-full px-4 py-1.5 font-semibold transition-colors duration-150 ${on(href) ? "seg-on" : "text-ink-2 hover:text-ink"}`}
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ConnectButton />
            {/* On a computer the extra pages sit behind this button; on a phone they're under More in the dock. */}
            <div ref={desktopMenuRef} className="relative hidden lg:block">
              <button
                onClick={() => setMenu(!menu)}
                aria-label={menu ? "Close menu" : "More pages"}
                aria-expanded={menu}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-sunk text-ink transition-transform active:scale-95"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="5" cy="12" r="1.8" />
                  <circle cx="12" cy="12" r="1.8" />
                  <circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>
              {menu && <div className="sheet absolute right-0 top-[calc(100%+8px)] z-40 w-64 space-y-0.5 rounded-3xl bg-surface p-2 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.7)]">{renderMoreList(DESKTOP_MORE)}</div>}
            </div>
          </div>
        </div>
        {msg && <div className="bg-sunk py-2 text-center text-sm text-ink">{msg}</div>}
      </header>

      {/* Phones: More opens as a sheet from the bottom. */}
      {menu && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="More pages">
          <button aria-label="Close" onClick={() => setMenu(false)} className="absolute inset-0 bg-black/60" />
          <div className="sheet absolute inset-x-3 max-h-[72dvh] overflow-y-auto space-y-0.5 rounded-[28px] bg-surface p-2" style={{ bottom: "calc(var(--dock-h, 5.5rem) + 0.5rem)" }}>
            {renderMoreList(MORE)}
          </div>
        </div>
      )}

      {/* Phones: one dock at the bottom. A page's buy bar goes in the slot above the tabs. */}
      <div ref={dock} className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:hidden">
        <div className="pointer-events-auto rounded-[30px] bg-sunk/95 p-1.5 shadow-[0_-8px_30px_rgb(0_0_0/0.55)] backdrop-blur-md">
          <div id="dock-slot" />
          <nav aria-label="Main" className="flex">
            {TABS.filter((t) => t[3]).map(([href, label, icon]) => (
              <Link
                key={href}
                href={href}
                aria-current={on(href) ? "page" : undefined}
                className={`flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold transition-colors duration-150 ${
                  on(href) ? "seg-on" : "text-ink-2"
                }`}
              >
                {icon}
                {label}
              </Link>
            ))}
            <button
              onClick={() => setMenu(!menu)}
              aria-expanded={menu}
              className={`flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold transition-colors duration-150 ${
                moreOn || menu ? "seg-on" : "text-ink-2"
              }`}
            >
              <I d={<><circle cx="5.5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18.5" cy="12" r="1.2" fill="currentColor" /></>} />
              More
            </button>
          </nav>
        </div>
      </div>
    </>
  );
}
