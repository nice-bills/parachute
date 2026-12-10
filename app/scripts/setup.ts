// One-time setup on a cluster: test-USDC mint, vault, seed liquidity.
//   RPC_URL=http://127.0.0.1:8899 npx tsx scripts/setup.ts
// Keys come from ../.keys (gitignored). Writes the public addresses to ../deploy.<cluster>.json.
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeMint2Instruction, getMinimumBalanceForRentExemptMint,
  getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction,
} from "@solana/spl-token";
import { configPda, depositIx, initializeIx, vaultPda, PROGRAM_ID } from "../src/lib/onchain";
import { sendIxs } from "../src/lib/send";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const cluster = RPC.includes("devnet") ? "devnet" : RPC.includes("127.0.0.1") || RPC.includes("localhost") ? "local" : "custom";
const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, f), "utf8"))));

(async () => {
  const c = new Connection(RPC, { commitment: "confirmed", disableRetryOnRateLimit: false });
  const admin = load("deployer.json");
  const oracle = load("oracle.json");
  if (cluster === "local") {
    for (const k of [admin, oracle]) await c.confirmTransaction(await c.requestAirdrop(k.publicKey, 100 * LAMPORTS_PER_SOL));
  }
  const out = path.resolve(__dirname, `../../deploy.${cluster}.json`);
  const prev = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : {};

  let usdc: PublicKey;
  if (prev.usdcMint) usdc = new PublicKey(prev.usdcMint);
  else {
    const mintKp = Keypair.generate();
    usdc = mintKp.publicKey;
    await sendIxs(c, [
      SystemProgram.createAccount({ fromPubkey: admin.publicKey, newAccountPubkey: usdc, space: MINT_SIZE, lamports: await getMinimumBalanceForRentExemptMint(c), programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(usdc, 6, oracle.publicKey, null),
    ], [admin, mintKp]);
    fs.writeFileSync(out, JSON.stringify({ ...prev, usdcMint: usdc.toBase58() }, null, 2));
  }
  console.log("test USDC mint", usdc.toBase58());

  if (!(await c.getAccountInfo(configPda()))) {
    console.log("initialize", await sendIxs(c, [initializeIx(admin.publicKey, usdc, oracle.publicKey, 5000)], [admin]));
  }

  if (!prev.seeded) {
    const seed = BigInt(process.env.SEED_USDC ?? 50_000) * 1_000_000n;
    const ata = getAssociatedTokenAddressSync(usdc, admin.publicKey);
    console.log("seed deposit", await sendIxs(c, [
      createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, admin.publicKey, usdc),
      createMintToInstruction(usdc, ata, oracle.publicKey, seed),
      depositIx(admin.publicKey, ata, seed),
    ], [admin, oracle]));
  }

  const info = { cluster, rpc: RPC, program: PROGRAM_ID.toBase58(), usdcMint: usdc.toBase58(), config: configPda().toBase58(), vault: vaultPda().toBase58(), oracle: oracle.publicKey.toBase58(), admin: admin.publicKey.toBase58(), seeded: true };
  fs.writeFileSync(out, JSON.stringify(info, null, 2));
  console.log(info);
})();
