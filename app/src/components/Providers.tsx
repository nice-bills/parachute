"use client";
import { ReactNode, useMemo } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { RPC_URL } from "@/lib/onchain";
import { phoneWallets } from "@/lib/deeplinkWallet";
import { WalletUIProvider } from "./WalletConnect";

export default function Providers({ children }: { children: ReactNode }) {
  // The site never opens inside a wallet app's browser.
  // - Computer: wallet extensions register themselves through Wallet Standard.
  // - Android: the wallet adapter adds Solana's Mobile Wallet Adapter, which asks the phone's
  //   wallet app to approve and keeps the person in Chrome.
  // - iPhone: Phantom and Solflare open only to approve, then send the person back to Safari.
  const wallets = useMemo(() => phoneWallets(), []);
  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletUIProvider>{children}</WalletUIProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
