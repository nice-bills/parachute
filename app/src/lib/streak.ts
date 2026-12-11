// No-claim discount, shared by the server (which signs the price) and the page (which shows it).
// Each cover in a row that ended without a payout takes 5% off the next one, up to 15%.
// Only covers of $50 or more that ended in the last 30 days count, and the discount
// applies to no more cover than the smallest cover in the streak, so a run of tiny
// covers can't buy a discount on a large one.
export const STREAK = { perCover: 0.05, max: 0.15, minCoverUsd: 50, lookbackDays: 30 };

export type Streak = { streak: number; discount: number; upToUsd: number; pending: number };
export const NO_STREAK: Streak = { streak: 0, discount: 0, upToUsd: 0, pending: 0 };

/** Premium in USD after the discount. */
export function discounted(rate: number, coverUsd: number, s: Streak | null): number {
  const full = rate * coverUsd;
  if (!s || s.discount <= 0) return full;
  return full - rate * Math.min(coverUsd, s.upToUsd) * s.discount;
}

export type EndedCover = { expiry: number; coverUsd: number; paid: boolean | null };

/** `ended` is every cover of this wallet that has ended; paid is null while it awaits settlement. */
export function streakFrom(ended: EndedCover[], nowSec: number): Streak {
  const since = nowSec - STREAK.lookbackDays * 86_400;
  const recent = ended
    .filter((c) => c.expiry <= nowSec && c.expiry >= since && c.coverUsd >= STREAK.minCoverUsd)
    .sort((a, b) => b.expiry - a.expiry);
  let streak = 0;
  let upTo = Infinity;
  let pending = 0;
  for (const c of recent) {
    if (c.paid === null) {
      pending++;
      continue; // not known yet: neither counts nor breaks
    }
    if (c.paid) break;
    streak++;
    upTo = Math.min(upTo, c.coverUsd);
  }
  const discount = Math.min(streak * STREAK.perCover, STREAK.max);
  return { streak, discount, upToUsd: streak ? upTo : 0, pending };
}
