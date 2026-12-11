// Builds public/explore.json: the cost of cover for every token on the Explore page,
// from CoinGecko. The app serves it straight away and refreshes it while running.
import fs from "node:fs";
import path from "node:path";
import { useFileCache } from "./file-cache";
import { buildExplore } from "../src/lib/server/explore";

(async () => {
  if (!process.argv.includes("--fresh")) useFileCache();
  const out = await buildExplore((m) => console.log(m));
  fs.writeFileSync(path.resolve(__dirname, "../public/explore.json"), JSON.stringify(out));
  console.log(`wrote ${out.rows.length} rows at ${out.at}`);
})();
