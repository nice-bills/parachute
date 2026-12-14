// The site's public address, for links we hand to wallets and Blink viewers. Behind Modal and the
// getparachute.onrender.com rewrite, req.url carries the container's own address (0.0.0.0:3000),
// so SITE_URL wins, then the forwarded host, then req.url.
export function siteOrigin(req: Request): string {
  const env = process.env.SITE_URL?.replace(/\/+$/, "");
  if (env) return env;
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (host) return `${req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https"}://${host}`;
  return new URL(req.url).origin;
}
