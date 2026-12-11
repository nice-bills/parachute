import type { Metadata } from "next";
import { Geist, Geist_Mono, Newsreader } from "next/font/google";
import Providers from "@/components/Providers";
import Nav from "@/components/Nav";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const newsreader = Newsreader({ variable: "--font-newsreader", subsets: ["latin"], style: ["normal"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Parachute: a price floor for any Solana token",
  description:
    "Buy a price floor from 1 to 30 days on any Solana token, priced from CoinGecko history and paid from an onchain vault.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${newsreader.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-paper text-ink">
        <Providers>
          <Nav />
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
