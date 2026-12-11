// Replay the past: run today's cover on every past week (or day) of real prices and
// count how often it would have paid. Uses CoinGecko daily closes, so it is a close
// stand-in for the real settlement, which averages the last hours before expiry.
import { payoutFraction, Layer } from "./pricing";

export type ReplayWindow = { start: number; end: number; s0: number; s1: number; R: number; pay: number };
export type Replay = { windows: ReplayWindow[]; paid: number; total: number; best: ReplayWindow | null; unit: string };

/** `history` is [unix ms, price] daily closes, oldest first. Windows don't overlap and end at the latest close. */
export function replay(history: [number, number][], tenor: number, layer: Layer, maxWindows = tenor === 1 ? 90 : Math.floor(365 / tenor)): Replay {
  const windows: ReplayWindow[] = [];
  for (let e = history.length - 1; e - tenor >= 0 && windows.length < maxWindows; e -= tenor) {
    const [t0, s0] = history[e - tenor];
    const [t1, s1] = history[e];
    if (!(s0 > 0 && s1 > 0)) continue;
    const R = s1 / s0 - 1;
    windows.push({ start: t0, end: t1, s0, s1, R, pay: payoutFraction(R, layer) });
  }
  windows.reverse();
  const paying = windows.filter((w) => w.pay > 0);
  const best = paying.reduce<ReplayWindow | null>((b, w) => (!b || w.pay > b.pay ? w : b), null);
  return { windows, paid: paying.length, total: windows.length, best, unit: tenor === 1 ? "day" : tenor === 7 ? "week" : `${tenor}-day stretch` };
}
