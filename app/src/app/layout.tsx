import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Providers from "@/components/Providers";
import Nav from "@/components/Nav";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Parachute: a price floor for any Solana token",
  description:
    "Buy a 1-day or 7-day price floor for any Solana token, priced from CoinGecko history and paid from an onchain vault.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-[#0b1020] text-slate-200">
        <Providers>
          <Nav />
          <main className="flex-1 mx-auto w-full max-w-6xl px-5 py-8">{children}</main>
          <footer className="border-t border-white/10 py-6 text-center text-xs text-slate-500">
            Data by{" "}
            <a className="underline hover:text-slate-300" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
              CoinGecko API
            </a>{" "}
            · Solana devnet · test USDC has no value
          </footer>
        </Providers>
      </body>
    </html>
  );
}
