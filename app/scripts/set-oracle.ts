// Point the program at a new quote signer (admin only), and optionally give it fees and test USDC.
//   RPC_URL=https://api.devnet.solana.com npx tsx scripts/set-oracle.ts <signer pubkey> [--fund]
// The old signer in ../.keys/oracle.json keeps the test-USDC mint authority and pays the USDC.
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { configPda, decodeConfig, setOracleIx } from "../src/lib/onchain";
import { sendIxs } from "../src/lib/send";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, f), "utf8"))));

(async () => {
  const target = new PublicKey(process.argv[2]);
  const fund = process.argv.includes("--fund");
  const c = new Connection(RPC, { commitment: "confirmed" });
  const admin = load("deployer.json");
  const before = decodeConfig((await c.getAccountInfo(configPda()))!.data);
  console.log("signer before", before.oracle.toBase58());
  if (!before.oracle.equals(target)) console.log("set_oracle", await sendIxs(c, [setOracleIx(admin.publicKey, target)], [admin]));
  if (fund) {
    const oracle = load("oracle.json");
    const usdc = before.usdcMint as PublicKey;
    const ata = getAssociatedTokenAddressSync(usdc, target);
    const sol = await c.getBalance(target);
    const ixs = [
      createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, target, usdc),
      createMintToInstruction(usdc, ata, oracle.publicKey, 1_000_000n * 1_000_000n),
    ];
    if (sol < 0.5 * LAMPORTS_PER_SOL) ixs.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: target, lamports: LAMPORTS_PER_SOL }));
    console.log("fund", await sendIxs(c, ixs, [admin, oracle]));
  }
  const after = decodeConfig((await c.getAccountInfo(configPda()))!.data);
  console.log("signer after", after.oracle.toBase58(), "sol", (await c.getBalance(target)) / LAMPORTS_PER_SOL);
})();
