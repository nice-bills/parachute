import { NextResponse, connection as dynamicRequest } from "next/server";
import nacl from "tweetnacl";
import { Keypair, PublicKey, Transaction, TransactionInstruction, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { connection, readConfig } from "@/lib/server/chain";
import { oracle, sign } from "@/lib/server/oracle";
import {
  buyPolicyIx, ed25519Ix, quoteMessage, settleMessage, settlePolicyIx, withdrawIx, publishIndexIx, decodePolicy,
  priceToU128, Quote, PROGRAM_ID, POLICY_DISC,
} from "@/lib/onchain";
import bs58 from "bs58";

// Run real attack transactions against the deployed program as simulations: same
// program, same accounts, same checks, but nothing is sent. Each attack names the
// error the program must answer with.
const BONK = new PublicKey("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const ADMIN = new PublicKey(process.env.NEXT_PUBLIC_ADMIN ?? "HCQBmpzMMG6w3NYzaLPBDqF5mr1ssMWwXAhNBbNH7UvR");

async function simulate(ixs: TransactionInstruction[], payer: PublicKey) {
  const { blockhash } = await connection.getLatestBlockhash();
  const tx = new Transaction({ feePayer: payer, recentBlockhash: blockhash }).add(...ixs);
  const r = await connection.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true });
  const logs = r.value.logs ?? [];
  const code = logs.map((l) => /Error Code: (\w+)/.exec(l)?.[1]).find(Boolean) ?? (r.value.err ? JSON.stringify(r.value.err) : "accepted");
  return { code, logs: logs.slice(-6) };
}

export async function GET() {
  await dynamicRequest();
  try {
    const cfg = await readConfig();
    const usdc = getAssociatedTokenAddressSync(cfg.usdcMint, ADMIN);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const s0 = priceToU128(0.00000186);
    const base = (over: Partial<Quote> = {}): Quote => ({
      policyId: BigInt(Math.floor(Math.random() * 2 ** 48)), buyer: ADMIN, coveredMint: BONK, cover: 1_000_000_000n,
      premium: 25_000_000n, s0, floor: (s0 * 8n) / 10n, limit: (s0 * 4n) / 10n, start: now, expiry: now + 7n * 86400n,
      validUntil: now + 60n, ...over,
    });
    const fake = Keypair.generate();
    const signedBy = (k: Keypair | null, msg: Uint8Array) =>
      k ? ed25519Ix(k.publicKey, msg, nacl.sign.detached(msg, k.secretKey)) : ed25519Ix(oracle().publicKey, msg, sign(msg));

    // An open policy to attack, if there is one.
    const pols = await connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(POLICY_DISC()) } }] });
    const all = pols.map((p) => ({ key: p.pubkey, p: decodePolicy(p.account.data) }));
    const open = all.find((x) => x.p.status === 0 && Number(x.p.expiry) * 1000 > Date.now());
    const ended = all.find((x) => x.p.status === 0 && Number(x.p.expiry) * 1000 <= Date.now()) ?? open;

    const attacks: { name: string; how: string; expect: string; run: () => Promise<{ code: string; logs: string[] }> }[] = [
      {
        name: "Pay a cent instead of the quoted premium",
        how: "Take a real signed quote and lower the premium to $0.01 before sending it.",
        expect: "BadSignature",
        run: () => { const q = base(); return simulate([signedBy(null, quoteMessage(q)), buyPolicyIx({ ...q, premium: 10_000n }, usdc)], ADMIN); },
      },
      {
        name: "Write your own quote",
        how: "Sign a quote with your own key instead of Parachute's price signer.",
        expect: "WrongOracle",
        run: () => { const q = base({ premium: 1n }); return simulate([signedBy(fake, quoteMessage(q)), buyPolicyIx(q, usdc)], ADMIN); },
      },
      {
        name: "Skip the signature check",
        how: "Send the purchase without the signature instruction in front of it.",
        expect: "MissingSignature",
        run: () => simulate([buyPolicyIx(base(), usdc)], ADMIN),
      },
      {
        name: "Use an old quote after the price moved",
        how: "Send a quote whose 90-second window has passed.",
        expect: "QuoteExpired",
        run: () => { const q = base({ validUntil: now - 10n }); return simulate([signedBy(null, quoteMessage(q)), buyPolicyIx(q, usdc)], ADMIN); },
      },
      {
        name: "Buy more cover than the vault can pay",
        how: "Ask for $10 million of cover against a $50,000 vault.",
        expect: "VaultFull",
        run: () => { const q = base({ cover: 10_000_000_000_000n, premium: 1_000_000n }); return simulate([signedBy(null, quoteMessage(q)), buyPolicyIx(q, usdc)], ADMIN); },
      },
      {
        name: "Settle with a made-up crash price",
        how: "Sign a settlement price of almost zero with your own key.",
        expect: ended ? "WrongOracle" : "skipped",
        run: async () => {
          if (!ended) return { code: "skipped", logs: ["No policy to attack right now."] };
          const owner = getAssociatedTokenAddressSync(cfg.usdcMint, ended.p.owner);
          const msg = settleMessage(ended.key, ended.p.coveredMint, 1n, ended.p.expiry);
          return simulate([signedBy(fake, msg), settlePolicyIx(fake.publicKey, ended.key, owner, 1n)], ADMIN);
        },
      },
      {
        name: "Settle early, while the price is down",
        how: "Try to settle an open policy before it expires.",
        expect: open ? "NotExpired" : "skipped",
        run: async () => {
          if (!open) return { code: "skipped", logs: ["No open policy to attack right now."] };
          const owner = getAssociatedTokenAddressSync(cfg.usdcMint, open.p.owner);
          const msg = settleMessage(open.key, open.p.coveredMint, 1n, open.p.expiry);
          return simulate([signedBy(fake, msg), settlePolicyIx(fake.publicKey, open.key, owner, 1n)], ADMIN);
        },
      },
      {
        name: "Pull all the money out of the vault",
        how: "As the biggest depositor, withdraw every share while cover is open.",
        expect: cfg.reserved > 0n ? "CapitalLocked" : "skipped",
        run: async () => {
          if (cfg.reserved === 0n) return { code: "skipped", logs: ["No open cover right now."] };
          return simulate([withdrawIx(ADMIN, usdc, cfg.totalShares)], ADMIN);
        },
      },
      {
        name: "Publish a fake protection index",
        how: "Write a near-zero insurance price for BONK so lenders over-lend.",
        expect: "WrongOracle",
        run: () => simulate([publishIndexIx(fake.publicKey, BONK, s0, [1, 1, 1, 1, 1, 1], [0, 0, 0, 0, 0, 0])], ADMIN),
      },
    ];

    const results = [];
    for (const a of attacks) {
      const r = await a.run();
      results.push({ name: a.name, how: a.how, expect: a.expect, got: r.code, refused: a.expect === "skipped" ? null : r.code === a.expect, logs: r.logs });
    }
    // The settle-early check runs before the signature check, so the made-up price is refused as NotExpired while the policy is open.
    const fixUp = results.find((r) => r.name.startsWith("Settle with"));
    if (fixUp && fixUp.got === "NotExpired") {
      fixUp.refused = true;
      fixUp.expect = "NotExpired, then WrongOracle after expiry";
    }
    return NextResponse.json({ program: PROGRAM_ID.toBase58(), at: new Date().toISOString(), results });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
