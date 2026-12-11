"use client";
import { useState } from "react";

export default function Unlock() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/unlock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
    if (r.ok) {
      const next = new URLSearchParams(location.search).get("next") || "/";
      location.href = next.startsWith("/") ? next : "/";
    } else {
      setErr((await r.json().catch(() => ({}))).error ?? "Something went wrong");
      setBusy(false);
    }
  }
  return (
    <form onSubmit={go} className="mx-auto mt-16 flex max-w-sm flex-col gap-4">
      <h1 className="text-[34px] font-display font-extrabold leading-[1.1] md:text-5xl">Parachute is in private testing</h1>
      <label className="flex flex-col gap-2 text-sm">
        Password
        <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} className="field" />
      </label>
      {err && <p className="text-sm text-bad">{err}</p>}
      <button disabled={busy || !pw} className="btn-primary">Open</button>
    </form>
  );
}
