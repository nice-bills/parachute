import bs58 from "bs58";
import { connection } from "./chain";
import { oraclePublicKey } from "./oracle";
import { renewDue } from "./plans";
import { settlePolicy } from "./settle";
import { closeAllUnpaid } from "./loans";
import { PROGRAM_ID, POLICY_DISC, decodePolicy } from "../onchain";

const EVERY_MS = 5 * 60_000;
const FAIL_BACKOFF_MS = 30 * 60_000;
const failedAt = new Map<string, number>();

/** Settle covers that have ended and nobody has settled yet, a few at a time. */
async function settleDue() {
  const nowMs = Date.now();
  for (const [k, ts] of failedAt) if (nowMs - ts >= FAIL_BACKOFF_MS) failedAt.delete(k);
  const accs = await connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(POLICY_DISC()) } }] });
  const now = nowMs / 1000;
  const due = accs.filter(({ pubkey, account }) => {
    const p = decodePolicy(account.data);
    if (p.status !== 0 || Number(p.expiry) > now - 120) return false;
    const prevFail = failedAt.get(pubkey.toBase58());
    return !prevFail || nowMs - prevFail >= FAIL_BACKOFF_MS;
  });
  for (const { pubkey } of due.slice(0, 5)) {
    const addr = pubkey.toBase58();
    try {
      await settlePolicy(pubkey);
      failedAt.delete(addr);
    } catch (e) {
      failedAt.set(addr, Date.now());
      console.warn(`keeper settle ${addr}:`, (e as Error).message);
    }
  }
}

let started = false;

/** On an always-on server, settle ended covers, close unpaid loans, and renew auto-renewing
 *  plans every few minutes, so nobody has to open the site for any of it to happen. KEEPER=off turns it off. */
export function startKeeper() {
  if (started || process.env.KEEPER === "off" || !oraclePublicKey()) return;
  started = true;
  const round = async () => {
    await settleDue().catch((e) => console.warn("keeper settle:", (e as Error).message));
    const closed = await closeAllUnpaid().catch((e) => {
      console.warn("keeper loans:", (e as Error).message);
      return [];
    });
    if (closed.length) console.log("keeper loans:", JSON.stringify(closed));
    const r = await renewDue().catch((e) => ({ renewed: [], skipped: [{ plan: "-", why: (e as Error).message }] }));
    if (r.renewed.length || r.skipped.length) console.log("keeper renew:", JSON.stringify(r));
  };
  setTimeout(round, 30_000);
  setInterval(round, EVERY_MS);
}
