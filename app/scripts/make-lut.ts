// Devnet: an address lookup table holding the accounts every swap-with-a-floor transaction
// shares, so the swap, the signature check and the cover purchase fit in one transaction.
// Writes src/lib/swapLut.ts.   RPC_URL=https://api.devnet.solana.com npx tsx scripts/make-lut.ts
import fs from "node:fs";
import path from "node:path";
import { AddressLookupTableProgram, ComputeBudgetProgram, Connection, Ed25519Program, Keypair, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PROGRAM_ID, configPda, vaultPda } from "../src/lib/onchain";
import { TEST_TOKENS } from "../src/lib/testTokens";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const keys = path.resolve(__dirname, "../../.keys");
const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keys, "deployer.json"), "utf8"))));
const USDC = new PublicKey("izygPxKQoRD3HCoJew5pxfxheBMkdW656815NCHiFaD");
const SIGNERS = [new PublicKey("9YsWtzHyMBdDsbiRb6wSQL81XqR3yxkXUmNUVWdbqWqG"), new PublicKey("J44WJiAy8dmR2NJ3gHubsiJQ3Jx4Hw4HG4fV5ysaMzTD")];
const REAL = ["DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"];

(async () => {
  const c = new Connection(RPC, "confirmed");
  const addrs = [
    PROGRAM_ID, configPda(), vaultPda(), USDC, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, SystemProgram.programId,
    SYSVAR_INSTRUCTIONS_PUBKEY, ComputeBudgetProgram.programId, Ed25519Program.programId,
    ...SIGNERS.map((s) => getAssociatedTokenAddressSync(USDC, s)),
    ...TEST_TOKENS.map((t) => new PublicKey(t.mint)),
    ...TEST_TOKENS.flatMap((t) => SIGNERS.map((s) => getAssociatedTokenAddressSync(new PublicKey(t.mint), s))),
    ...REAL.map((m) => new PublicKey(m)),
  ];
  const slot = await c.getSlot("finalized");
  const [create, lut] = AddressLookupTableProgram.createLookupTable({ authority: payer.publicKey, payer: payer.publicKey, recentSlot: slot });
  const extend = AddressLookupTableProgram.extendLookupTable({ lookupTable: lut, authority: payer.publicKey, payer: payer.publicKey, addresses: addrs });
  const tx = new Transaction().add(create, extend);
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(payer);
  const sig = await c.sendRawTransaction(tx.serialize());
  await c.confirmTransaction(sig, "confirmed");
  console.log("lut", lut.toBase58(), addrs.length, "addresses", sig);
  fs.writeFileSync(
    path.resolve(__dirname, "../src/lib/swapLut.ts"),
    `// Made by scripts/make-lut.ts: the devnet lookup table for swap-with-a-floor transactions.\nexport const SWAP_LUT = "${lut.toBase58()}";\n`,
  );
})();
