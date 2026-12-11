import type { Explore } from "./server/explore";

export type ReportRow = { id: string; symbol: string; name: string; group: string; R: number; cost: (number | null)[]; pay: number[]; start: number; end: number };
export type Report = { at: string; from: number; to: number; rows: ReportRow[] };

/** The weekly crash report: the last 7 days for every listed Explore token, worst first. */
export function toReport(e: Explore): Report {
  const rows = e.rows
    .filter((r) => r.listed && r.week)
    .map((r) => ({ id: r.id, symbol: r.symbol, name: r.name, group: r.group, ...r.week! }))
    .sort((a, b) => a.R - b.R);
  const mode = (xs: number[]) => xs.sort((a, b) => xs.filter((x) => x === b).length - xs.filter((x) => x === a).length)[0] ?? 0;
  return { at: e.at, from: mode(rows.map((r) => r.start)), to: mode(rows.map((r) => r.end)), rows };
}
