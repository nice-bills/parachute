// The tokens Parachute lists on the Explore page, grouped the way people think of them.
// Stocks and real-world assets trade only on weekdays underneath, so they follow one rule:
// 7-day cover only, bought on a weekday, so every policy ends on a trading day.

export type Group = "major" | "meme" | "stock" | "rwa";

export const GROUPS: { id: Group; name: string; note: string }[] = [
  { id: "major", name: "Solana majors", note: "The big Solana tokens." },
  { id: "meme", name: "Memecoins", note: "The most traded Solana memecoins." },
  { id: "stock", name: "Stocks on Solana", note: "xStocks: tokens that track a real share. 7-day cover, bought on weekdays." },
  { id: "rwa", name: "Real-world assets", note: "Tokenized gold on Solana. 7-day cover, bought on weekdays." },
];

export const UNIVERSE: { id: string; symbol: string; group: Group }[] = [
  { id: "solana", symbol: "SOL", group: "major" },
  { id: "jupiter-exchange-solana", symbol: "JUP", group: "major" },
  { id: "jito-governance-token", symbol: "JTO", group: "major" },
  { id: "pyth-network", symbol: "PYTH", group: "major" },
  { id: "raydium", symbol: "RAY", group: "major" },
  { id: "bonk", symbol: "BONK", group: "meme" },
  { id: "dogwifcoin", symbol: "WIF", group: "meme" },
  { id: "popcat", symbol: "POPCAT", group: "meme" },
  { id: "fartcoin", symbol: "FARTCOIN", group: "meme" },
  { id: "pudgy-penguins", symbol: "PENGU", group: "meme" },
  { id: "official-trump", symbol: "TRUMP", group: "meme" },
  { id: "nvidia-xstock", symbol: "NVDAx", group: "stock" },
  { id: "tesla-xstock", symbol: "TSLAx", group: "stock" },
  { id: "apple-xstock", symbol: "AAPLx", group: "stock" },
  { id: "alphabet-xstock", symbol: "GOOGLx", group: "stock" },
  { id: "coinbase-xstock", symbol: "COINx", group: "stock" },
  { id: "sp500-xstock", symbol: "SPYx", group: "stock" },
  { id: "tether-gold-tokens", symbol: "XAUt0", group: "rwa" },
  { id: "pax-gold", symbol: "PAXG", group: "rwa" },
];

export const groupOf = (coinId: string): Group | null => UNIVERSE.find((u) => u.id === coinId)?.group ?? null;

/** Stocks and real-world assets: weekday markets underneath. */
export const tradesWeekdaysOnly = (coinId: string) => {
  const g = groupOf(coinId);
  return g === "stock" || g === "rwa" || /-xstock|xstocks/.test(coinId);
};

/** Why a stock or real-world asset can't be covered right now, or null if it can. */
export function weekdayRule(coinId: string, tenor: number, now = new Date()): string | null {
  if (!tradesWeekdaysOnly(coinId)) return null;
  if (tenor % 7 !== 0) return "Stocks and real-world assets get 7 or 14-day cover, so every policy ends on a trading day.";
  const d = now.getUTCDay();
  if (d === 0 || d === 6) return "Stocks and real-world assets can be covered on weekdays only, so the policy ends on a trading day.";
  return null;
}

/** Only list a token when this much trades a day, so its price can settle fairly. */
export const MIN_VOLUME_USD = 1_000_000;
