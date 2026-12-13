import fs from "node:fs";
import path from "node:path";
import { CG_PLAN } from "../coingecko";
import { buildExplore, Explore } from "./explore";

// The Explore table: served from the last build at once, rebuilt in the background
// every hour when a CoinGecko key is set (without one, a rebuild takes minutes and
// would slow every other request down, so the saved file is used as it is).
let live: Explore | null = null;
let building = false;

// On a host with a lasting disk (DATA_DIR), the last rebuild is kept there, so a restart
// starts from it instead of the copy shipped with the app.
const saved = () => (process.env.DATA_DIR ? path.join(process.env.DATA_DIR, "explore.json") : null);

function read(file: string): Explore | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function fromFile(): Explore | null {
  const kept = saved() ? read(saved()!) : null;
  const shipped = read(path.join(process.cwd(), "public", "explore.json"));
  if (kept && (!shipped || Date.parse(kept.at) > Date.parse(shipped.at))) return kept;
  return shipped;
}

function keep(e: Explore) {
  const f = saved();
  if (!f) return;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(e));
  } catch {
    // A full or read-only disk only means the next restart rebuilds.
  }
}

export function getExplore(): Explore | null {
  const e = live ?? fromFile();
  const stale = !e || Date.now() - Date.parse(e.at) > 3_600_000;
  if (stale && !building && CG_PLAN !== "public") {
    building = true;
    buildExplore()
      .then((x) => {
        live = x;
        keep(x);
      })
      .catch(() => undefined)
      .finally(() => (building = false));
  }
  return e;
}
