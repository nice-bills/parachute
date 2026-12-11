import { unlockToken } from "@/proxy";

export async function POST(req: Request) {
  const { password } = (await req.json().catch(() => ({}))) as { password?: string };
  const pw = process.env.SITE_PASSWORD?.trim();
  if (!pw || password?.trim() !== pw) return Response.json({ error: "That password isn't right" }, { status: 401 });
  const res = Response.json({ ok: true });
  res.headers.set(
    "Set-Cookie",
    `pc_unlock=${await unlockToken(pw)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`,
  );
  return res;
}
