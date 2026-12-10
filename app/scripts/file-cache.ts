import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { setCache } from "../src/lib/coingecko";

/** Disk cache for scripts, so a backtest re-run makes no new CoinGecko calls. */
export function useFileCache(dir = path.resolve(__dirname, "../../data/cache")) {
  fs.mkdirSync(dir, { recursive: true });
  const f = (k: string) => path.join(dir, crypto.createHash("sha1").update(k).digest("hex") + ".json");
  setCache({
    get: (k) => (fs.existsSync(f(k)) ? JSON.parse(fs.readFileSync(f(k), "utf8")) : undefined),
    set: (k, v) => fs.writeFileSync(f(k), JSON.stringify(v)),
  });
}
