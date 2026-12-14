import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { quotesFor } from "@/lib/server/market";
import { parseSlug } from "@/lib/share";

// What a short share link opens in a normal browser: one card that says what the floor
// does and a button to get it. The picture X shows comes from /api/og.
type Props = { params: Promise<{ slug: string }> };

// Every share link is different, so the page is built when it is opened.
export const instant = false;

const site = () => (process.env.SITE_URL || "https://getparachute.onrender.com").replace(/\/+$/, "");
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const length = (days: number) => (days === 1 ? "1 day" : "7 days");

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const { token, days } = parseSlug((await params).slug);
  const sym = await quotesFor(token, { facts: false }).then((t) => t.coin.symbol.toUpperCase()).catch(() => token.toUpperCase());
  const title = `Protect your ${sym} for ${length(days)} | Parachute`;
  const description = `If ${sym} falls more than 10% in ${days === 1 ? "the next day" : "the next 7 days"}, you get paid in USDC. Priced from a year of CoinGecko prices. Solana devnet, test USDC.`;
  const image = `${site()}/api/og?token=${encodeURIComponent(token)}&days=${days}`;
  return {
    title,
    description,
    openGraph: { title, description, url: `${site()}/p/${(await params).slug}`, siteName: "Parachute", images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

async function Card({ params }: Props) {
  await connection();
  const { token, days } = parseSlug((await params).slug);
  const t = await quotesFor(token, { facts: false }).catch(() => null);
  if (!t)
    return (
      <div className="card p-6">
        <p className="text-ink-2">We couldn&apos;t find that token. You can look it up on the home page.</p>
        <Link href="/" className="btn-accent mt-5 inline-flex min-h-12 items-center px-6">Open Parachute</Link>
      </div>
    );
  const sym = t.coin.symbol.toUpperCase();
  const q = t.quotes.find((x) => x.tenor === days && x.layer === 0);
  return (
    <div className="card p-6 sm:p-8">
      <div className="flex items-center gap-3">
        {t.coin.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={t.coin.image} alt="" width={44} height={44} className="rounded-full" />
        ) : null}
        <h1 className="text-3xl font-extrabold tracking-tight">Protect your {sym}</h1>
      </div>
      <p className="mt-4 text-lg text-ink-2">
        If {sym} falls more than 10% in {days === 1 ? "the next day" : "the next 7 days"}, you get paid in USDC. You can pick a different floor before you buy.
      </p>
      {q?.ok ? <p className="mt-3 text-ink-2">Today it costs <span className="num font-bold text-ink">{usd(q.rate * 1000)}</span> to protect $1,000.</p> : null}
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href={`/?token=${encodeURIComponent(t.coin.id)}&days=${days}`} className="btn-accent inline-flex min-h-12 items-center px-6">
          Get this floor
        </Link>
        <Link href={`/check?q=${encodeURIComponent(t.coin.id)}`} className="btn-quiet inline-flex min-h-12 items-center px-6">
          Check how risky {sym} is
        </Link>
      </div>
      <p className="mt-5 text-sm text-ink-3">Solana devnet. Test USDC has no value.</p>
    </div>
  );
}

export default function SharePage({ params }: Props) {
  return (
    <div className="mx-auto max-w-xl py-6">
      <Suspense fallback={<div className="card p-6 text-ink-3">Loading…</div>}>
        <Card params={params} />
      </Suspense>
    </div>
  );
}
