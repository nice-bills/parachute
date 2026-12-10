// One-time setup on a cluster: test-USDC mint, vault, seed liquidity.
//   RPC_URL=http://127.0.0.1:8899 npx tsx scripts/setup.ts
// Keys come from ../.keys (gitignored). Writes the public addresses to ../deploy.<cluster>.json.
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { configPda, depositIx, initializeIx, vaultPda, PROGRAM_ID } from "../src/lib/onchain";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const cluster = RPC.includes("devnet") ? "devnet" : RPC.includes("127.0.0.1") || RPC.includes("localhost") ? "local" : "custom";
const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, f), "utf8"))));

(async () => {
  const c = new Connection(RPC, "confirmed");
  const admin = load("deployer.json");
  const oracle = load("oracle.json");
  if (cluster === "local") {
    for (const k of [admin, oracle]) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 100 * LAMPORTS_PER_SOL));
  }
  const out = path.resolve(__dirname, `../../deploy.${cluster}.json`);
  const prev = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : {};

  const usdc = prev.usdcMint
    ? new (await import("@solana/web3.js")).PublicKey(prev.usdcMint)
    : await createMint(c, admin, oracle.publicKey, null, 6);
  console.log("test USDC mint", usdc.toBase58());

  if (!(await c.getAccountInfo(configPda()))) {
    const tx = new Transaction().add(initializeIx(admin.publicKey, usdc, oracle.publicKey, 5000));
    console.log("initialize", await sendAndConfirmTransaction(c, tx, [admin]));
  }

  const seed = BigInt(process.env.SEED_USDC ?? 50_000) * 1_000_000n;
  const ata = await getOrCreateAssociatedTokenAccount(c, admin, usdc, admin.publicKey);
  await mintTo(c, admin, usdc, ata.address, oracle, seed);
  const tx = new Transaction().add(depositIx(admin.publicKey, ata.address, seed));
  console.log("seed deposit", await sendAndConfirmTransaction(c, tx, [admin]));

  const info = { cluster, rpc: RPC, program: PROGRAM_ID.toBase58(), usdcMint: usdc.toBase58(), config: configPda().toBase58(), vault: vaultPda().toBase58(), oracle: oracle.publicKey.toBase58(), admin: admin.publicKey.toBase58() };
  fs.writeFileSync(out, JSON.stringify(info, null, 2));
  console.log(info);
})();
