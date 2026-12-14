// Short share links: getparachute.onrender.com/p/bonk opens a 7-day floor on BONK,
// /p/bonk-1d a 1-day one. The same path is a page with a picture for X and, through
// actions.json, a Blink for wallets that show them.
export type ShareTarget = { token: string; days: 1 | 7 };

export const shareSlug = (token: string, days: 1 | 7 = 7) => `${encodeURIComponent(token)}${days === 1 ? "-1d" : ""}`;

export function parseSlug(slug: string): ShareTarget {
  const s = decodeURIComponent(slug).trim();
  const m = s.match(/^(.*)-(1|7)d$/);
  return m && m[1] ? { token: m[1], days: m[2] === "1" ? 1 : 7 } : { token: s || "bonk", days: 7 };
}
