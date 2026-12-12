"use client";
// The top bar on black, and on phones a dark pill tab bar pinned to the bottom of the screen.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { ConnectButton } from "./WalletConnect";

const I = ({ d }: { d: ReactNode }) => (
  <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);

/** The six main places: in the phone tab bar and the desktop top bar. */
const TABS: [string, string, ReactNode][] = [
  ["/buy", "Buy", <I key="s" d={<><path d="M7 7h11l-3-3M17 17H6l3 3" /></>} />],
  ["/", "Cover", <I key="c" d={<><path d="M3.5 11a8.5 6.5 0 0 1 17 0Z" /><path d="M4 11l8 9 8-9M12 11v9" /></>} />],
  ["/borrow", "Borrow", <I key="b" d={<><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2c-.5-.8-1.5-1.3-2.8-1.3-1.6 0-2.8.8-2.8 2s1.2 1.7 2.8 2.1 2.8.9 2.8 2.1-1.2 2-2.8 2c-1.3 0-2.4-.5-2.9-1.4M12 6.3v1.6M12 16.1v1.6" /></>} />],
  ["/wallet", "Wallet", <I key="w" d={<><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M16 12.5h2M3 9.5h18" /></>} />],
  ["/policies", "Covers", <I key="p" d={<><rect x="5" y="3.5" width="14" height="17" rx="2.5" /><path d="M9 8.5h6M9 12h6M9 15.5h3" /></>} />],
  ["/vault", "Vault", <I key="v" d={<><path d="M4 10l8-5 8 5" /><path d="M5.5 10v8M10 10v8M14 10v8M18.5 10v8M4 19.5h16" /></>} />],
];
/** Everything else, behind the menu. */
const MORE: [string, string][] = [
  ["/explore", "Markets"],
  ["/report", "This week"],
  ["/proof", "Proof"],
  ["/red-team", "Try to cheat it"],
];

export default function Nav() {
  const path = usePathname();
  const { publicKey } = useWallet();
  const [msg, setMsg] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  async function faucet() {
    if (!publicKey) return setMsg("Connect a wallet first.");
    setMsg("Minting 1,000 test USDC…");
    const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58() }) }).then((r) => r.json());
    setMsg(r.error ? r.error : `Sent 1,000 test USDC${r.sol ? " and 0.02 test SOL for fees" : ""}.`);
    setTimeout(() => setMsg(null), 6000);
  }
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  return (
    <>
      <header className="sticky top-0 z-30 bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 md:gap-6 md:px-6">
          <Link href="/" className="flex items-center gap-2 whitespace-nowrap text-[19px] font-extrabold tracking-[-0.03em] text-ink">
            <svg aria-hidden width="22" height="22" viewBox="0 0 20 20" fill="none">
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
            <div className="relative">
              <button
                onClick={() => setMenu(!menu)}
                aria-label={menu ? "Close menu" : "More pages"}
                aria-expanded={menu}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-sunk text-ink transition-transform active:scale-95"
              >
                {menu ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="5" cy="12" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="19" cy="12" r="1.8" />
                  </svg>
                )}
              </button>
              {menu && (
                <div className="sheet absolute right-0 top-[calc(100%+8px)] z-40 w-56 rounded-3xl bg-surface p-2 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.7)]">
                  {MORE.map(([href, label]) => (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setMenu(false)}
                      className={`block rounded-2xl px-4 py-3 text-[15px] font-semibold ${on(href) ? "bg-sunk text-ink" : "text-ink hover:bg-sunk"}`}
                    >
                      {label}
                    </Link>
                  ))}
                  <button
                    onClick={() => {
                      faucet();
                      setMenu(false);
                    }}
                    className="mt-1 w-full rounded-2xl bg-sunk px-4 py-3 text-left text-[15px] font-semibold text-ink"
                  >
                    Get test USDC
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        {msg && <div className="bg-sunk py-2 text-center text-sm text-ink">{msg}</div>}
      </header>

      {/* Phones: the tab bar, floating over the bottom of the page. */}
      <nav
        aria-label="Main"
        className="fixed inset-x-3 bottom-[calc(0.6rem+env(safe-area-inset-bottom))] z-30 flex rounded-full bg-sunk/95 p-1.5 shadow-[0_12px_40px_-8px_rgb(0_0_0/0.8)] backdrop-blur-md lg:hidden"
      >
        {TABS.map(([href, label, icon]) => (
          <Link
            key={href}
            href={href}
            aria-current={on(href) ? "page" : undefined}
            className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold transition-colors duration-150 ${
              on(href) ? "seg-on" : "text-ink-2"
            }`}
          >
            {icon}
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
