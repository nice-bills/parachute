import fs from "node:fs";
import { createHash } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import nacl from "tweetnacl";
import bs58 from "bs58";

// The oracle key signs quotes and settlement prices. It lives only on the server:
// ORACLE_SECRET_KEY (a JSON byte array or base58) in the host's environment settings,
// ORACLE_SEED (any long random string, e.g. one the host generates, hashed into an
// ed25519 seed, so the secret never has to be copied anywhere), or ORACLE_KEYPAIR_PATH
// pointing at a local keypair file during development.
let kp: Keypair | null = null;
export function oracle(): Keypair {
  if (kp) return kp;
  const raw = process.env.ORACLE_SECRET_KEY?.trim();
  const seed = process.env.ORACLE_SEED?.trim();
  if (seed) {
    kp = Keypair.fromSeed(createHash("sha256").update(`parachute-oracle:${seed}`).digest());
  } else if (raw) {
    kp = Keypair.fromSecretKey(raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw));
  } else if (process.env.ORACLE_KEYPAIR_PATH) {
    kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ORACLE_KEYPAIR_PATH, "utf8"))));
  } else {
    throw new Error("Oracle key not set: add ORACLE_SEED or ORACLE_SECRET_KEY to the environment");
  }
  return kp;
}
export const sign = (msg: Uint8Array) => nacl.sign.detached(msg, oracle().secretKey);

/** The signer's public key, or null when no key is configured. */
export function oraclePublicKey(): string | null {
  try {
    return oracle().publicKey.toBase58();
  } catch {
    return null;
  }
}
