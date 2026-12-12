// Devnet only: make test copies of a few real tokens to borrow against. Their prices come
// from the real coins on CoinGecko; the tokens themselves have no value. The old oracle key
// is the mint authority (so a local faucet can mint), and the hosted price signer gets a large
// stock so the hosted faucet can hand some out. Writes src/lib/testTokens.ts.
//   RPC_URL=https://api.devnet.solana.com npx tsx scripts/make-test-tokens.ts
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, f), "utf8"))));
const HOSTED = new PublicKey("9YsWtzHyMBdDsbiRb6wSQL81XqR3yxkXUmNUVWdbqWqG");
const OUT = path.resolve(__dirname, "../src/lib/testTokens.ts");

const WANT = [
  { symbol: "BONK", name: "Bonk", coingeckoId: "bonk", decimals: 5, stock: 200_000_000_000n },
  { symbol: "WIF", name: "dogwifhat", coingeckoId: "dogwifcoin", decimals: 6, stock: 20_000_000n },
  { symbol: "JUP", name: "Jupiter", coingeckoId: "jupiter-exchange-solana", decimals: 6, stock: 20_000_000n },
];

(async () => {
  const c = new Connection(RPC, { commitment: "confirmed" });
  const payer = load("deployer.json");
  const minter = load("oracle.json");
  const done: { symbol: string; name: string; coingeckoId: string; decimals: number; mint: string }[] = [];
  for (const t of WANT) {
    const mint = await createMint(c, payer, minter.publicKey, null, t.decimals);
    const ata = await getOrCreateAssociatedTokenAccount(c, payer, mint, HOSTED);
    await mintTo(c, payer, mint, ata.address, minter, t.stock * 10n ** BigInt(t.decimals));
    console.log(t.symbol, mint.toBase58());
    done.push({ symbol: t.symbol, name: t.name, coingeckoId: t.coingeckoId, decimals: t.decimals, mint: mint.toBase58() });
  }
  const body = `// Devnet test copies of real tokens, made by scripts/make-test-tokens.ts. They have no value;
// their prices come from the real coins on CoinGecko.
export type TestToken = { symbol: string; name: string; coingeckoId: string; decimals: number; mint: string };
export const TEST_TOKENS: TestToken[] = ${JSON.stringify(done, null, 2)};
export const testTokenByMint = (mint: string) => TEST_TOKENS.find((t) => t.mint === mint);
export const testTokenBySymbol = (s: string) => TEST_TOKENS.find((t) => t.symbol.toLowerCase() === s.toLowerCase());
`;
  fs.writeFileSync(OUT, body);
  console.log("wrote", OUT);
})();
