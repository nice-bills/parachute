import { Connection, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { RPC_URL, configPda, decodeConfig } from "../onchain";
import { oracle } from "./oracle";

export const connection = new Connection(process.env.RPC_URL ?? RPC_URL, "confirmed");

export async function readConfig() {
  const acc = await connection.getAccountInfo(configPda());
  if (!acc) throw new Error("Parachute isn't initialized on this cluster yet.");
  return decodeConfig(acc.data);
}

export async function usdcMint(): Promise<PublicKey> {
  if (process.env.NEXT_PUBLIC_USDC_MINT) return new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT);
  return (await readConfig()).usdcMint;
}

/** Send instructions paid and signed by the oracle key. */
export async function sendAsOracle(ixs: TransactionInstruction[]) {
  const tx = new Transaction().add(...ixs);
  return sendAndConfirmTransaction(connection, tx, [oracle()], { commitment: "confirmed" });
}
