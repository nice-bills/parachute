// Devnet check of the iPhone buy path, with a throwaway wallet standing in for Phantom:
// the page encrypts an unsigned buy for signTransaction, the "wallet" decrypts it, signs it and
// sends it back encrypted, and the page decrypts it and sends it to Solana itself.
// Needs config.oracle to be the key at ORACLE_KEYPAIR_PATH while it runs (test only).
import fs from "node:fs";
import path from "node:path";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { buyPolicyIx, ed25519Ix, policyPda, priceToU128, quoteMessage, Quote } from "../src/lib/onchain";
import { sendIxs } from "../src/lib/send";

const keys = path.resolve(__dirname, "../../.keys");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
const deployer = load(path.join(keys, "deployer.json"));
const oracle = load(process.env.ORACLE_KEYPAIR_PATH!);
const MINT = new PublicKey("izygPxKQoRD3HCoJew5pxfxheBMkdW656815NCHiFaD");
const POPCAT = new PublicKey("7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr");
const c = new Connection(process.env.RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const enc = (o: unknown, shared: Uint8Array) => {
  const nonce = nacl.randomBytes(24);
  return { nonce: bs58.encode(nonce), data: bs58.encode(nacl.box.after(new TextEncoder().encode(JSON.stringify(o)), nonce, shared)) };
};
const dec = (data: string, nonce: string, shared: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(nacl.box.open.after(bs58.decode(data), bs58.decode(nonce), shared)!));

(async () => {
  const buyer = Keypair.generate();
  console.log("test wallet", buyer.publicKey.toBase58());
  const ata = getAssociatedTokenAddressSync(MINT, buyer.publicKey);
  await sendIxs(c, [
    SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: buyer.publicKey, lamports: 0.02 * LAMPORTS_PER_SOL }),
    createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata, buyer.publicKey, MINT),
    createMintToInstruction(MINT, ata, oracle.publicKey, 5_000_000),
  ], [deployer, oracle]);
  console.log("funded with 0.02 SOL and 5 test USDC");

  // Connect: both sides make x25519 keys and share a secret, as with Phantom's /connect.
  const dapp = nacl.box.keyPair();
  const wallet = nacl.box.keyPair();
  const shared = nacl.box.before(wallet.publicKey, dapp.secretKey);
  const walletShared = nacl.box.before(dapp.publicKey, wallet.secretKey);
  const session = "test-session";

  // The page builds the buy (a $5 cover, ends in 2 minutes) the same way sendWith does.
  const s0 = priceToU128(0.05);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const id = new BigUint64Array(1);
  crypto.getRandomValues(id);
  const q: Quote = { policyId: id[0], buyer: buyer.publicKey, coveredMint: POPCAT, cover: 5_000_000n, premium: 50_000n,
    s0, floor: (s0 * 9000n) / 10000n, limit: (s0 * 3000n) / 10000n, start: now, expiry: now + 120n, validUntil: now + 90n };
  const msg = quoteMessage(q);
  const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: buyer.publicKey, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }),
    ed25519Ix(oracle.publicKey, msg, nacl.sign.detached(msg, oracle.secretKey)),
    buyPolicyIx(q, ata),
  );
  const out = enc({ transaction: bs58.encode(tx.serialize({ requireAllSignatures: false, verifySignatures: false })), session }, shared);

  // "Phantom": open the payload, check the session, sign, send the signed transaction back.
  const got = dec(out.data, out.nonce, walletShared);
  if (got.session !== session) throw new Error("session mismatch");
  const t = Transaction.from(bs58.decode(got.transaction));
  t.partialSign(buyer);
  const back = enc({ transaction: bs58.encode(t.serialize()) }, walletShared);

  // The page, on return: decrypt, read the id, send it itself, confirm.
  const signed = bs58.decode(dec(back.data, back.nonce, shared).transaction);
  let sig: string;
  try { sig = bs58.encode(VersionedTransaction.deserialize(signed).signatures[0]); }
  catch { sig = bs58.encode(Transaction.from(signed).signature!); }
  const sent = await c.sendRawTransaction(signed, { maxRetries: 5 });
  console.log("id read before sending matches:", sent === sig);
  await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  const pol = await c.getAccountInfo(policyPda(q.policyId));
  console.log("bought", sig, "policy account exists:", !!pol, policyPda(q.policyId).toBase58());
})().catch((e) => { console.error("FAILED", e.message ?? e); process.exit(1); });
