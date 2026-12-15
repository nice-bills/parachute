import { setCache } from "../coingecko";

// One bounded in-memory cache for the server process: fresh spot quotes live for 15 seconds,
// onchain price batches for 1 minute, regular CoinGecko answers for 5 minutes, and slow-changing
// ones (coin lists, history) for an hour.
const MAX_ENTRIES = 500;
const store = new Map<string, { v: unknown; until: number }>();
const ttl = (k: string) => {
  if (k.startsWith("fresh:")) return 15_000;
  if (k.startsWith("onchain-price:")) return 60_000;
  if (k.includes("days=365") || k.startsWith("/search") || k.includes("/contract/")) return 3_600_000;
  return 300_000;
};
let installed = false;
export function installCache() {
  if (installed) return;
  installed = true;
  setCache({
    get(k) {
      const e = store.get(k);
      if (!e) return undefined;
      if (Date.now() > e.until) return void store.delete(k);
      return e.v;
    },
    set(k, v) {
      const now = Date.now();
      store.delete(k);
      if (store.size >= MAX_ENTRIES) {
        for (const [ek, ev] of store) {
          if (now > ev.until) store.delete(ek);
        }
        while (store.size >= MAX_ENTRIES) {
          const oldest = store.keys().next().value;
          if (oldest === undefined) break;
          store.delete(oldest);
        }
      }
      store.set(k, { v, until: now + ttl(k) });
    },
  });
}
