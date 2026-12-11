// Devnet test of the vault position: the throwaway test wallet deposits $100, then withdraws half.
//   APP=http://localhost:3000 npx tsx scripts/vault-test.ts
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { depositIxs, withdrawIxs } from "../src/lib/client";
import { sendIxs } from "../src/lib/send";

const APP = process.env.APP ?? "http://localhost:3000";
const w = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../.keys/streak-test.json"), "utf8"))));
const c = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const pos = () => fetch(`${APP}/api/vault/position?wallet=${w.publicKey.toBase58()}`).then((r) => r.json());

(async () => {
  const v = await fetch(`${APP}/api/vault`).then((r) => r.json());
  const mint = new PublicKey(v.usdcMint);
  console.log("deposit", await sendIxs(c, depositIxs(w.publicKey, mint, 100_000_000n), [w]));
  const p1 = await pos();
  console.log("after deposit", p1);
  console.log("withdraw", await sendIxs(c, withdrawIxs(w.publicKey, mint, BigInt(Math.floor((p1.shares / 2) * 1e6))), [w]));
  console.log("after withdraw", await pos());
})();
