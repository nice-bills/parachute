import { connection as dynamicRequest } from "next/server";
import { getExplore } from "@/lib/server/exploreStore";
import { computeVix } from "@/lib/vix";

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));
}

export async function GET(req: Request) {
  await dynamicRequest();
  const explore = getExplore();
  if (!explore) return new Response("Unavailable", { status: 503 });
  const vix = computeVix(explore);
  const q = new URL(req.url).searchParams.get("token")?.trim().toLowerCase();
  const tok = q ? vix.tokens.find((t) => t.symbol.toLowerCase() === q || t.id.toLowerCase() === q) : null;

  const left = tok ? `Parachute · ${tok.symbol} 7d −10%` : `Solana LT-VIX`;
  const right = tok ? `$${tok.cost7d10.toFixed(2)} / $1K · VIX ${tok.vix.toFixed(0)}` : `${vix.headline.toFixed(1)} · ${vix.regime}`;
  const lw = Math.max(118, left.length * 7.6 + 24);
  const rw = Math.max(114, right.length * 7.6 + 24);
  const w = Math.round(lw + rw);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="28" role="img" aria-label="${esc(left)}: ${esc(right)}">
  <rect width="${w}" height="28" rx="14" fill="#141311"/>
  <rect x="${Math.round(lw)}" width="${Math.round(rw)}" height="28" rx="14" fill="#1f7a4d"/>
  <rect x="${Math.round(lw)}" width="14" height="28" fill="#1f7a4d"/>
  <g font-family="Inter, -apple-system, BlinkMacSystemFont, sans-serif" font-size="12" font-weight="700">
    <text x="${Math.round(lw / 2)}" y="18" fill="#f4f0e7" text-anchor="middle">${esc(left)}</text>
    <text x="${Math.round(lw + rw / 2)}" y="18" fill="#ffffff" text-anchor="middle">${esc(right)}</text>
  </g>
</svg>`;

  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=60",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
