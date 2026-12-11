// Publish today's protection index onchain for a list of tokens.
//   APP=http://localhost:3000 npx tsx scripts/publish-index.ts bonk dogwifcoin popcat ...
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { publishIndexIx, priceToU128 } from "../src/lib/onchain";
import { sendIxs } from "../src/lib/send";

const APP = process.env.APP ?? "http://localhost:3000";
const keys = path.resolve(__dirname, "../../.keys");
const oracle = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, "oracle.json"), "utf8"))));
const c = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const DEFAULT = ["bonk", "dogwifcoin", "popcat", "jupiter-exchange-solana", "fartcoin", "solana", "raydium", "jito-governance-token", "pudgy-penguins", "book-of-meme"];

(async () => {
  for (const coin of process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT) {
    try {
      const t = await fetch(`${APP}/api/token?q=${coin}`).then((r) => r.json());
      if (t.error || !t.coin.mint) { console.log(coin, "skipped:", t.error ?? "no Solana mint"); continue; }
      type Q = { tenor: number; layer: number; ok: boolean; rate: number; pAny: number };
      const qs = (t.quotes as Q[]).sort((a, b) => a.tenor - b.tenor || a.layer - b.layer);
      const rates = qs.map((q) => (q.ok ? Math.max(1, Math.round(q.rate * 10_000)) : 0));
      const pany = qs.map((q) => Math.round(q.pAny * 10_000));
      const sig = await sendIxs(c, [publishIndexIx(oracle.publicKey, new PublicKey(t.coin.mint), priceToU128(t.coin.price), rates, pany)], [oracle]);
      console.log(coin, rates.join(","), sig.slice(0, 12));
    } catch (e) {
      console.log(coin, "failed:", (e as Error).message);
    }
  }
})();
