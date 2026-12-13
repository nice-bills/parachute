import bs58 from "bs58";
import { connection } from "./chain";
import { oraclePublicKey } from "./oracle";
import { renewDue } from "./plans";
import { settlePolicy } from "./settle";
import { PROGRAM_ID, POLICY_DISC, decodePolicy } from "../onchain";

const EVERY_MS = 5 * 60_000;

/** Settle covers that have ended and nobody has settled yet, a few at a time. */
async function settleDue() {
  const accs = await connection.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(POLICY_DISC()) } }] });
  const now = Date.now() / 1000;
  const due = accs.filter(({ account }) => {
    const p = decodePolicy(account.data);
    return p.status === 0 && Number(p.expiry) <= now - 120;
  });
  for (const { pubkey } of due.slice(0, 5)) await settlePolicy(pubkey).catch(() => undefined);
}

let started = false;

/** On an always-on server, settle ended covers and renew auto-renewing ones every few
 *  minutes, so nobody has to open the site for either to happen. KEEPER=off turns it off. */
export function startKeeper() {
  if (started || process.env.KEEPER === "off" || !oraclePublicKey()) return;
  started = true;
  const round = async () => {
    await settleDue().catch((e) => console.warn("keeper settle:", (e as Error).message));
    const r = await renewDue().catch((e) => ({ renewed: [], skipped: [{ plan: "-", why: (e as Error).message }] }));
    if (r.renewed.length || r.skipped.length) console.log("keeper renew:", JSON.stringify(r));
  };
  setTimeout(round, 30_000);
  setInterval(round, EVERY_MS);
}
