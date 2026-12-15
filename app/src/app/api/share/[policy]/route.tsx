import { ImageResponse } from "next/og";
import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/server/chain";
import { coinByMint } from "@/lib/coingecko";
import { PROGRAM_ID, decodePolicy, STATUS, u128ToPrice } from "@/lib/onchain";

// The picture a buyer shares when a cover ends: how it went, read from the policy on Solana.
// Every number comes from the chain, so the picture can't claim a payout that didn't happen.

const usd = (n: number, d = 2) => `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const px = (n: number) => (n >= 1 ? usd(n, n >= 100 ? 2 : 4) : `$${n.toPrecision(3)}`);

export async function GET(_req: Request, ctx: { params: Promise<{ policy: string }> }) {
  const { policy } = await ctx.params;
  let key: PublicKey;
  try {
    key = new PublicKey(policy);
  } catch {
    return new Response("Not a policy address", { status: 400 });
  }
  const acc = await connection.getAccountInfo(key);
  if (!acc || !acc.owner.equals(PROGRAM_ID)) return new Response("No such policy", { status: 404 });
  let p: ReturnType<typeof decodePolicy>;
  try {
    p = decodePolicy(acc.data);
  } catch {
    return new Response("Not a policy", { status: 400 });
  }
  const status = STATUS[p.status] ?? "Open";
  const mint = p.coveredMint.toBase58();
  const coin = await coinByMint(mint).catch(() => null);
  const sym = coin?.symbol.toUpperCase() ?? `${mint.slice(0, 4)}…`;
  const cover = Number(p.cover) / 1e6;
  const premium = Number(p.premium) / 1e6;
  const payout = Number(p.payout) / 1e6;
  const s0 = u128ToPrice(p.s0);
  const floor = u128ToPrice(p.floor);
  const settle = u128ToPrice(p.settlePrice) || s0;
  const secs = Number(p.expiry) - Number(p.start);
  const length = secs >= 86_400 ? `${Math.round(secs / 86_400)}-day` : `${Math.max(1, Math.round(secs / 3600))}-hour`;
  const drop = settle / s0 - 1;

  const [head, big, tone, sub] =
    status === "Paid out"
      ? [`${sym} fell ${Math.round(-drop * 100)}%. Parachute paid.`, `+${usd(payout)}`, "#1f7a4d", `${Math.round((payout / premium) * 10) / 10}× what the cover cost`]
      : status === "Sold back"
        ? [`Sold my ${sym} cover back early`, usd(payout), "#151412", `Paid ${usd(premium)} for it`]
        : status === "Open"
          ? [`${sym} is covered`, usd(cover, 0), "#151412", `Paid if it ends below ${px(floor)}`]
          : [`${sym} held up. No payout needed.`, usd(cover, 0), "#151412", "kept covered the whole time"];

  // A small chart: the price from the day bought to the day it settled, the floor dashed,
  // and the area below the floor hatched (what the cover protected).
  const W = 920;
  const H = 330;
  const lo = Math.min(s0, settle, floor) * 0.94;
  const hi = Math.max(s0, settle, floor) * 1.04;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const mid = (s0 + settle) / 2 + (s0 - settle) * 0.25;
  const line = `M0 ${y(s0)} C ${W * 0.3} ${y(s0)}, ${W * 0.45} ${y(mid)}, ${W * 0.6} ${y(mid)} S ${W * 0.85} ${y(settle)}, ${W} ${y(settle)}`;
  const hatch = Array.from({ length: 40 }, (_, i) => i * 28)
    .map((x) => `M${x} ${H} L${x + H - y(floor)} ${y(floor)}`)
    .join(" ");

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#0b0b0a", padding: 60 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", background: "#eee9df", borderRadius: 56, padding: 60, color: "#151412" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 34, fontWeight: 700 }}>
              <div style={{ width: 52, height: 52, borderRadius: 26, background: "#1f7a4d", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: 30 }}>P</div>
              Parachute
            </div>
            <div style={{ display: "flex", fontSize: 26, color: "#625e56", background: "#e2dccf", borderRadius: 30, padding: "10px 22px" }}>
              {length} cover · devnet
            </div>
          </div>
          <div style={{ display: "flex", marginTop: 56, fontSize: 40, color: "#625e56" }}>{head}</div>
          <div style={{ display: "flex", fontSize: 168, fontWeight: 800, letterSpacing: -8, lineHeight: 1, color: tone, marginTop: 8 }}>{big}</div>
          <div style={{ display: "flex", fontSize: 34, color: "#625e56", marginTop: 12 }}>{sub}</div>
          <div style={{ display: "flex", marginTop: 40, position: "relative" }}>
            <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
              <defs>
                <clipPath id="below">
                  <rect x="0" y={y(floor)} width={W} height={H - y(floor)} />
                </clipPath>
              </defs>
              <path d={hatch} stroke="#1f7a4d" strokeOpacity="0.35" strokeWidth="3" clipPath="url(#below)" />
              <path d={`M0 ${y(floor)} L${W} ${y(floor)}`} stroke="#151412" strokeWidth="3" strokeDasharray="12 10" />
              <path d={line} fill="none" stroke="#151412" strokeWidth="6" strokeLinecap="round" />
              <circle cx={W} cy={y(settle)} r="12" fill={tone} />
            </svg>
          </div>
          <div style={{ display: "flex", marginTop: "auto", gap: 24 }}>
            {[
              ["Protected", usd(cover, 0)],
              ["Cost", usd(premium)],
              ["To my wallet", status === "Open" ? "—" : usd(payout)],
            ].map(([k, v]) => (
              <div key={k} style={{ flex: 1, display: "flex", flexDirection: "column", background: "#f8f5ee", borderRadius: 28, padding: "22px 28px" }}>
                <div style={{ display: "flex", fontSize: 26, color: "#8d887e" }}>{k}</div>
                <div style={{ display: "flex", fontSize: 44, fontWeight: 700, marginTop: 4 }}>{v}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    { width: 1160, height: 1300, headers: { "cache-control": "public, max-age=60" } },
  );
}
