/**
 * Monthly commitment report (read only — computes from existing data, writes nothing).
 *
 *  - Commitment: for a month, how many sessions each player attended against the
 *    package that was running that month ("حضر 7 من 12").
 *  - Plans: how many packages of each size were paid in that month (8 / 12 / 16 ...)
 *    and who paid them.
 */
import type { Player, HistoryEntry } from '../types';
import { isPackageType, getSessionCount, packageStart } from './subscription';
import { SINGLE_SESSION } from './constants';
import { addDays, addOneMonth, diffDays, localToday } from './dates';

export interface CommitmentRow {
  player: Player;
  plan: string; // e.g. "12 حصة", or SINGLE_SESSION / "بدون اشتراك"
  planSessions: number; // 0 when there is no package
  attended: number; // attendance days inside the month
  expected: number; // sessions expected so far this month (package sessions spread over its days)
  percent: number | null; // attended / expected * 100 (null without a package)
}

export const NO_PLAN = 'بدون اشتراك';

function daysInMonth(monthKey: string): number {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Share of the month that has passed (1 for past months, 0 for future ones). */
export function monthElapsedFraction(monthKey: string, today = localToday()): number {
  const todayMonth = today.slice(0, 7);
  if (monthKey < todayMonth) return 1;
  if (monthKey > todayMonth) return 0;
  return Number(today.slice(8, 10)) / daysInMonth(monthKey);
}

/**
 * Packages overlapping the month and the sessions expected from them inside it:
 * each package's sessions are spread over its month window, and only the days that
 * fall inside this month (and not after today) count.
 */
function packagesInMonth(history: HistoryEntry[], monthKey: string, today: string) {
  const monthStart = `${monthKey}-01`;
  const monthEnd = `${monthKey}-${String(daysInMonth(monthKey)).padStart(2, '0')}`;
  const lastDay = today < monthEnd ? today : monthEnd;
  let expected = 0;
  const running: HistoryEntry[] = [];
  history
    .filter(h => h && h.date && isPackageType(h.subType))
    .sort((a, b) => packageStart(a).localeCompare(packageStart(b)) || (a.timestamp || 0) - (b.timestamp || 0))
    .forEach(h => {
      const start = packageStart(h);
      const end = addDays(addOneMonth(start), -1); // last day of the package month
      if (start > monthEnd || end < monthStart) return;
      running.push(h);
      const from = start > monthStart ? start : monthStart;
      const to = end < lastDay ? end : lastDay;
      const overlap = to >= from ? diffDays(from, to) + 1 : 0;
      expected += (getSessionCount(h.subType) * overlap) / (diffDays(start, end) + 1);
    });
  return { latest: running[running.length - 1] || null, expected };
}

const isRealPlayer = (p: Player) => !p.isSystem && !p.isDeleted;

export function computeCommitment(players: Player[], monthKey: string, today = localToday()): CommitmentRow[] {
  const rows: CommitmentRow[] = [];

  players.filter(isRealPlayer).forEach(player => {
    const history = player.history || [];
    const attended = new Set((player.attendance || []).filter(d => d && d.startsWith(monthKey))).size;
    const { latest: sub, expected: rawExpected } = packagesInMonth(history, monthKey, today);
    const paidSingle = history.some(h => h.subType === SINGLE_SESSION && h.date?.startsWith(monthKey));
    const expected = Math.round(rawExpected);

    if (expected === 0 && attended === 0) return; // not around this month (or month not started)

    const planSessions = sub && expected > 0 ? getSessionCount(sub.subType) : 0;
    rows.push({
      player,
      plan: sub && expected > 0 ? sub.subType : paidSingle ? SINGLE_SESSION : NO_PLAN,
      planSessions,
      attended,
      expected,
      percent: expected > 0 ? Math.round((attended / expected) * 100) : null,
    });
  });

  // Lowest commitment first (the players who need a call), players without a package last.
  return rows.sort((a, b) => {
    if (a.percent === null && b.percent === null) return b.attended - a.attended;
    if (a.percent === null) return 1;
    if (b.percent === null) return -1;
    return a.percent - b.percent;
  });
}

export interface PlanGroup {
  plan: string;
  sessions: number;
  count: number; // packages paid (a player who paid twice counts twice)
  revenue: number;
  players: { player: Player; times: number; paid: number }[];
}

/** Packages paid in the month, grouped by size (8, 12, 16 ...). */
export function computePlanBreakdown(players: Player[], monthKey: string): PlanGroup[] {
  const groups = new Map<string, PlanGroup>();
  players.filter(isRealPlayer).forEach(player => {
    (player.history || [])
      .filter(h => h && h.date?.startsWith(monthKey) && isPackageType(h.subType))
      .forEach(h => {
        const g = groups.get(h.subType) || {
          plan: h.subType, sessions: getSessionCount(h.subType), count: 0, revenue: 0, players: [],
        };
        g.count += 1;
        g.revenue += h.paid || 0;
        const row = g.players.find(x => x.player.id === player.id);
        if (row) {
          row.times += 1;
          row.paid += h.paid || 0;
        } else {
          g.players.push({ player, times: 1, paid: h.paid || 0 });
        }
        groups.set(h.subType, g);
      });
  });
  return [...groups.values()].sort((a, b) => a.sessions - b.sessions);
}

/** Months that have any attendance or payment, newest first (always includes the current month). */
export function availableMonths(players: Player[], today = localToday()): string[] {
  const set = new Set<string>([today.slice(0, 7)]);
  players.filter(isRealPlayer).forEach(p => {
    p.attendance?.forEach(d => d && set.add(d.slice(0, 7)));
    p.history?.forEach(h => h?.date && set.add(h.date.slice(0, 7)));
  });
  return [...set].filter(k => /^\d{4}-\d{2}$/.test(k)).sort().reverse();
}
