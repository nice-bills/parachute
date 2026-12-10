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
  ["/policies", "Policies"],
  ["/vault", "Vault"],
  ["/proof", "Proof"],
  ["/red-team", "Try to cheat"],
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
  return (
    <header className="border-b border-white/10 bg-[#0b1020]/80 backdrop-blur sticky top-0 z-20">
      <div className="mx-auto max-w-6xl px-5 h-16 flex items-center gap-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight text-white">
          <span className="text-2xl leading-none">🪂</span> Parachute
          <span className="ml-1 rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-orange-300">devnet</span>
        </Link>
        <nav className="hidden md:flex gap-1 text-sm">
          {LINKS.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              className={`rounded-md px-3 py-1.5 ${path === href ? "bg-white/10 text-white" : "text-slate-400 hover:text-white"}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <button onClick={faucet} className="text-xs rounded-md border border-white/15 px-3 py-2 text-slate-300 hover:bg-white/5">
            Get test USDC
          </button>
          <WalletButton />
        </div>
      </div>
      {msg && <div className="text-center text-xs py-1.5 bg-orange-500/10 text-orange-200">{msg}</div>}
      <nav className="md:hidden flex gap-1 overflow-x-auto px-4 pb-2 text-sm">
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} className={`whitespace-nowrap rounded-md px-3 py-1 ${path === href ? "bg-white/10 text-white" : "text-slate-400"}`}>
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
