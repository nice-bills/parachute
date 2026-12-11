"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";

const WalletButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton), {
  ssr: false,
});

const LINKS = [
  ["/", "Get cover"],
  ["/explore", "Explore"],
  ["/report", "This week"],
  ["/policies", "Policies"],
  ["/vault", "Vault"],
  ["/proof", "Proof"],
] as const;

export default function Nav() {
  const path = usePathname();
  const { publicKey } = useWallet();
  const [msg, setMsg] = useState<string | null>(null);
  async function faucet() {
    if (!publicKey) return setMsg("Connect a wallet first.");
    setMsg("Minting 1,000 test USDC…");
    const r = await fetch("/api/faucet", { method: "POST", body: JSON.stringify({ owner: publicKey.toBase58() }) }).then((r) => r.json());
    setMsg(r.error ? r.error : `Sent 1,000 test USDC${r.sol ? " and 0.02 test SOL for fees" : ""}.`);
    setTimeout(() => setMsg(null), 6000);
  }
  const [menu, setMenu] = useState(false);
  return (
    <header className="border-b border-line bg-paper/80 backdrop-blur sticky top-0 z-20">
      <div className="mx-auto max-w-6xl px-4 md:px-5 h-16 flex items-center gap-3 md:gap-6">
        <Link href="/" className="flex items-center gap-2 font-medium text-ink whitespace-nowrap">
          <svg aria-hidden width="20" height="20" viewBox="0 0 20 20" fill="none" className="text-accent-ink">
            <path d="M2 9a8 6 0 0 1 16 0Z" fill="currentColor" />
            <path d="M2.5 9 10 17l7.5-8M10 9v8" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
          </svg>
          Parachute
          <span className="ml-1 hidden sm:inline text-xs font-normal text-ink-3">Devnet</span>
        </Link>
        <nav className="hidden md:flex gap-1 text-sm">
          {LINKS.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              className={`relative whitespace-nowrap px-3 py-1.5 transition-colors duration-150 ${path === href ? "text-ink after:absolute after:inset-x-3 after:-bottom-[16px] after:h-[1.5px] after:bg-accent" : "text-ink-2 hover:text-ink"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 md:gap-3">
          <button
            onClick={faucet}
            className="hidden md:block whitespace-nowrap text-xs rounded-md border border-line-strong px-3 py-2 text-ink-2 hover:bg-ink/[0.04]"
          >
            Get test USDC
          </button>
          <WalletButton />
          <button
            onClick={() => setMenu(!menu)}
            aria-label={menu ? "Close menu" : "Open menu"}
            aria-expanded={menu}
            className="md:hidden flex h-10 w-10 items-center justify-center rounded-lg border border-line-strong text-ink"
          >
            {menu ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            )}
          </button>
        </div>
      </div>
      {msg && <div className="text-center text-xs py-1.5 bg-accent/[0.12] text-accent-ink">{msg}</div>}
      {menu && (
        <nav className="md:hidden border-t border-line px-4 py-3 space-y-1 text-base">
          {LINKS.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              onClick={() => setMenu(false)}
              className={`block rounded-md px-3 py-2.5 ${path === href ? "bg-ink/[0.06] text-ink" : "text-ink-2"}`}
            >
              {label}
            </Link>
          ))}
          <button
            onClick={() => {
              faucet();
              setMenu(false);
            }}
            className="mt-2 w-full rounded-md border border-line-strong px-3 py-2.5 text-left text-ink-2"
          >
            Get test USDC
          </button>
        </nav>
      )}
    </header>
  );
}
