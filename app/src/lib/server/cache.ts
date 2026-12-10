import { setCache } from "../coingecko";

// One in-memory cache for the server process: CoinGecko answers live for 5 minutes,
// slow-changing ones (coin lists, history) for an hour.
const store = new Map<string, { v: unknown; until: number }>();
const ttl = (k: string) => (k.includes("days=365") || k.startsWith("/search") || k.includes("/contract/") ? 3_600_000 : 300_000);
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
      store.set(k, { v, until: Date.now() + ttl(k) });
    },
  });
}
