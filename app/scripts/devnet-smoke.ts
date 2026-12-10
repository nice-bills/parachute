// Buy real devnet policies through the running app's API, as a wallet would.
//   APP=http://localhost:3000 npx tsx scripts/devnet-smoke.ts bonk:1:1:250 dogwifcoin:7:0:100
// Each argument is coin:tenorDays:layerIndex:coverUsd. The buyer is the deployer key.
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { buyIxs, SignedQuote } from "../src/lib/client";
import { policyPda } from "../src/lib/onchain";
import { sendIxs } from "../src/lib/send";

const APP = process.env.APP ?? "http://localhost:3000";
const keys = path.resolve(__dirname, "../../.keys");
const buyer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, "deployer.json"), "utf8"))));
const c = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");

(async () => {
  const v = await fetch(`${APP}/api/vault`).then((r) => r.json());
  const mint = new PublicKey(v.usdcMint);
  const ata = getAssociatedTokenAddressSync(mint, buyer.publicKey);
  await sendIxs(c, [createAssociatedTokenAccountIdempotentInstruction(buyer.publicKey, ata, buyer.publicKey, mint)], [buyer]);
  const f = await fetch(`${APP}/api/faucet`, { method: "POST", body: JSON.stringify({ owner: buyer.publicKey.toBase58() }) }).then((r) => r.json());
  console.log("faucet", f);
  for (const arg of process.argv.slice(2)) {
    const [coin, tenor, layer, cover] = arg.split(":");
    const sq = (await fetch(`${APP}/api/quote`, {
      method: "POST",
      body: JSON.stringify({ coin, tenor: Number(tenor), layer: Number(layer), coverUsd: Number(cover), buyer: buyer.publicKey.toBase58() }),
    }).then((r) => r.json())) as SignedQuote & { error?: string; pricing: unknown };
    if (sq.error) { console.log(arg, "refused:", sq.error); continue; }
    const sig = await sendIxs(c, buyIxs(sq, mint), [buyer]);
    console.log(arg, "premium", Number(sq.quote.premium) / 1e6, "policy", policyPda(BigInt(sq.quote.policyId)).toBase58(), "tx", sig);
  }
})();
