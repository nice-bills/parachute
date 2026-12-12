import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter_Tight } from "next/font/google";
import Providers from "@/components/Providers";
import { PhoneReturnNotice } from "@/components/WalletConnect";
import Nav from "@/components/Nav";
import "./globals.css";

const interTight = Inter_Tight({ variable: "--font-inter-tight", subsets: ["latin"], weight: ["400", "500", "600", "700", "800"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

// Let the page run under the phone's bottom bar so the pinned price bar can pad itself above it.
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

export const metadata: Metadata = {
  title: "Parachute: a price floor for any Solana token",
  description:
    "Buy a price floor from 1 to 30 days on any Solana token, priced from CoinGecko history and paid from an onchain vault.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${interTight.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-paper text-ink">
        <Providers>
          <Nav />
          <PhoneReturnNotice />
          <main className="flex-1 mx-auto w-full max-w-6xl px-5 py-10 md:px-8 md:py-14">{children}</main>
          <footer className="border-t border-line py-6 text-center text-xs text-ink-3">
            Data by{" "}
            <a className="underline hover:text-ink-2" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
              CoinGecko API
            </a>{" "}
            on Solana devnet. Test USDC has no value.
          </footer>
        </Providers>
      </body>
    </html>
  );
}
