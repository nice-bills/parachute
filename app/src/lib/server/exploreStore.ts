import fs from "node:fs";
import path from "node:path";
import { CG_PLAN } from "../coingecko";
import { buildExplore, Explore } from "./explore";

// The Explore table: served from the last build at once, rebuilt in the background
// every hour when a CoinGecko key is set (without one, a rebuild takes minutes and
// would slow every other request down, so the saved file is used as it is).
let live: Explore | null = null;
let building = false;

function fromFile(): Explore | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "public", "explore.json"), "utf8"));
  } catch {
    return null;
  }
}

export function getExplore(): Explore | null {
  const e = live ?? fromFile();
  const stale = !e || Date.now() - Date.parse(e.at) > 3_600_000;
  if (stale && !building && CG_PLAN !== "public") {
    building = true;
    buildExplore()
      .then((x) => (live = x))
      .catch(() => undefined)
      .finally(() => (building = false));
  }
  return e;
}
