"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { ConnectButton } from "./WalletConnect";


const LINKS = [
  ["/", "Get cover"],
  ["/wallet", "Wallet"],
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
    <header className="sticky top-0 z-20 bg-paper/85 backdrop-blur">
      <div className="mx-auto max-w-6xl px-4 md:px-5 h-16 flex items-center gap-3 md:gap-6">
        <Link href="/" className="flex items-center gap-2 text-lg font-extrabold tracking-[-0.02em] text-ink whitespace-nowrap">
          <svg aria-hidden width="20" height="20" viewBox="0 0 20 20" fill="none" className="text-accent">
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
              className={`whitespace-nowrap rounded-full px-3.5 py-1.5 font-medium transition-colors duration-150 ${path === href ? "bg-surface text-ink" : "text-ink-2 hover:text-ink"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 md:gap-3">
          <button
            onClick={faucet}
            className="hidden md:block whitespace-nowrap rounded-full bg-surface px-3.5 py-2 text-sm font-medium text-ink-2 hover:bg-sunk hover:text-ink"
          >
            Get test USDC
          </button>
          <ConnectButton />
          <button
            onClick={() => setMenu(!menu)}
            aria-label={menu ? "Close menu" : "Open menu"}
            aria-expanded={menu}
            className="md:hidden flex h-10 w-10 items-center justify-center rounded-full bg-surface text-ink"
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
      {msg && <div className="text-center text-sm py-2 bg-accent/[0.1] text-accent-ink">{msg}</div>}
      {menu && (
        <nav className="md:hidden border-t border-line px-4 py-3 space-y-1 text-base">
          {LINKS.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              onClick={() => setMenu(false)}
              className={`block rounded-2xl px-4 py-3 font-medium ${path === href ? "bg-surface text-ink" : "text-ink-2"}`}
            >
              {label}
            </Link>
          ))}
          <button
            onClick={() => {
              faucet();
              setMenu(false);
            }}
            className="mt-2 w-full rounded-2xl bg-surface px-4 py-3 text-left font-medium text-ink-2"
          >
            Get test USDC
          </button>
        </nav>
      )}
    </header>
  );
}
