import { Connection, Keypair, Transaction, TransactionInstruction, ComputeBudgetProgram } from "@solana/web3.js";

/**
 * Sign, send and confirm by polling over HTTP. Public devnet RPC often drops
 * websocket subscriptions, which makes web3.js's default confirm hang or expire.
 */
export async function sendIxs(c: Connection, ixs: TransactionInstruction[], signers: Keypair[], priorityMicroLamports = 2000) {
  const all = [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priorityMicroLamports }), ...ixs];
  for (let attempt = 0; attempt < 4; attempt++) {
    const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...all);
    tx.sign(...signers);
    const raw = tx.serialize();
    const sig = await c.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 0 });
    while ((await c.getBlockHeight("confirmed")) <= lastValidBlockHeight) {
      const st = (await c.getSignatureStatuses([sig])).value[0];
      if (st?.err) throw Object.assign(new Error(`Transaction failed: ${JSON.stringify(st.err)}`), { signature: sig });
      if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return sig;
      await c.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error("Transaction did not confirm after 4 tries");
}
