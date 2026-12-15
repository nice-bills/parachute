import { ImageResponse } from "next/og";
import { quotesFor } from "@/lib/server/market";

// The picture X shows under a shared Parachute link: which token, what the floor does,
// and today's price. Numbers come from the same quote the Blink uses.
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = u.searchParams.get("token") || "bonk";
  const days = u.searchParams.get("days") === "1" ? 1 : 7;
  let sym = token.toUpperCase().slice(0, 10);
  let logo: string | null = null;
  let price: string | null = null;
  try {
    const t = await quotesFor(token, { facts: false });
    sym = t.coin.symbol.toUpperCase();
    logo = t.coin.image && /\.(png|jpe?g)(\?|$)/i.test(t.coin.image) ? t.coin.image.replace("/small/", "/large/") : null;
    const q = t.quotes.find((x) => x.tenor === days && x.layer === 0);
    if (q?.ok) price = `${usd(q.rate * 1000)} per $1,000 today`;
  } catch {
    // Unknown token: still draw a picture, just without a price.
  }

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0b0b0a", padding: 48, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", color: "#f3efe6" }}>
          <div style={{ display: "flex", fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>Parachute</div>
          <div style={{ display: "flex", fontSize: 24, color: "#8d887e" }}>Solana devnet · test USDC</div>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", marginTop: 28, background: "#f3efe6", borderRadius: 40, padding: "44px 56px", color: "#151412" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {logo ? <img src={logo} alt="" width={96} height={96} style={{ borderRadius: 48 }} /> : <div style={{ display: "flex", width: 96, height: 96, borderRadius: 48, background: "#d9d3c6" }} />}
            <div style={{ display: "flex", fontSize: 76, fontWeight: 800, letterSpacing: -2 }}>{`Protect your ${sym}`}</div>
          </div>
          <div style={{ display: "flex", fontSize: 38, color: "#45423c", marginTop: 26, lineHeight: 1.3 }}>
            {`If ${sym} falls more than 10% in ${days === 1 ? "the next day" : "the next 7 days"}, you get paid in USDC.`}
          </div>
          <div style={{ display: "flex", marginTop: 34, gap: 18 }}>
            {price ? (
              <div style={{ display: "flex", fontSize: 32, fontWeight: 700, background: "#151412", color: "#f3efe6", borderRadius: 999, padding: "14px 30px" }}>{price}</div>
            ) : null}
            <div style={{ display: "flex", fontSize: 32, fontWeight: 700, background: "#2fd47a", color: "#0b0b0a", borderRadius: 999, padding: "14px 30px" }}>Tap to get one</div>
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "cache-control": "public, max-age=600" } },
  );
}
