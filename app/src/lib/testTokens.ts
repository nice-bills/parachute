// Devnet test copies of real tokens, made by scripts/make-test-tokens.ts. They have no value;
// their prices come from the real coins on CoinGecko.
export type TestToken = { symbol: string; name: string; coingeckoId: string; decimals: number; mint: string };
export const TEST_TOKENS: TestToken[] = [
  {
    "symbol": "BONK",
    "name": "Bonk",
    "coingeckoId": "bonk",
    "decimals": 5,
    "mint": "Fq17zW5TfHti4pYAiwRJ3vG1YJXYGvSMuDBo8xoR2aa9"
  },
  {
    "symbol": "WIF",
    "name": "dogwifhat",
    "coingeckoId": "dogwifcoin",
    "decimals": 6,
    "mint": "61CX91KaewvDaM7DkMZFJowHzsEvjVehZsX8VZ3BDe9C"
  },
  {
    "symbol": "JUP",
    "name": "Jupiter",
    "coingeckoId": "jupiter-exchange-solana",
    "decimals": 6,
    "mint": "hbHwDrfhJQqqzvfnZawzVXph4k5MFfxtnK4CtdSfqTw"
  }
];
export const testTokenByMint = (mint: string) => TEST_TOKENS.find((t) => t.mint === mint);
export const testTokenBySymbol = (s: string) => TEST_TOKENS.find((t) => t.symbol.toLowerCase() === s.toLowerCase());
