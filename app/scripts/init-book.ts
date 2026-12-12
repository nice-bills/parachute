// After the upgrade that adds loans: create the loan book (admin, once). Deposits and
// withdrawals read it to value the vault with the USDC out on loan.
//   RPC_URL=https://api.devnet.solana.com npx tsx scripts/init-book.ts
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair } from "@solana/web3.js";
import { bookPda, decodeBook, initBookIx } from "../src/lib/onchain";
import { sendIxs } from "../src/lib/send";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, f), "utf8"))));

(async () => {
  const c = new Connection(RPC, { commitment: "confirmed" });
  const admin = load("deployer.json");
  if (!(await c.getAccountInfo(bookPda()))) console.log("init_book", await sendIxs(c, [initBookIx(admin.publicKey)], [admin]));
  console.log("book", bookPda().toBase58(), decodeBook((await c.getAccountInfo(bookPda()))!.data));
})();
