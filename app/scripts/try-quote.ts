import { dailyPrices } from "../src/lib/coingecko";
import { quote, LAYERS, Tenor } from "../src/lib/pricing";
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ["bonk", "dogwifcoin", "solana"];
(async () => {
  for (const id of ids) {
    const p = await dailyPrices(id);
    const prices = p.map((x: any) => (Array.isArray(x) ? x[1] : x.price ?? x.p));
    for (const tenor of [1, 7] as Tenor[]) for (const l of LAYERS) {
      const q = quote({ prices, tenor, layer: l, tier: "mid" });
      console.log(id, tenor + "d", `${l.floorDrop}-${l.limitDrop}`, q.ok ? "OK" : "NO", "rate", (q.rate*100).toFixed(2)+"%", "pAny", (q.pAny*100).toFixed(1), "pFull", (q.pFull*100).toFixed(1), "textbook", (q.textbook.expPayout*100).toFixed(2)+"%", q.reason ?? "");
    }
  }
})();
