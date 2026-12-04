/**
 * End-of-month forecast (read only).
 *
 *   expected month profit = what is already in this month (same numbers as the top card)
 *                         + renewals due before the month ends × the real renewal rate
 *                           (players already late count only for the share of days left in the month)
 *                         + single sessions / extras for the remaining days (daily average of the last 30 days)
 *
 * The old page added a full month of renewals for every active player plus 30 more days of
 * single sessions (averaged only over days that had sessions), and ignored the money already
 * received this month — so it always came out too high.
 */
import type { Player, AppSettings, HistoryEntry } from '../types';
import { analyzePlayer, computeMonthlyTotals, isPackageType, packageStart } from './subscription';
import { addDays, addOneMonth, diffDays, localToday } from './dates';

export const OVERDUE_WINDOW_DAYS = 14; // expired longer than this = not counted as a renewal
const RATE_WINDOW_DAYS = 180; // renewal rate is learned from packages that ended in the last 6 months
const RENEW_GRACE_DAYS = 30; // a new package within 30 days of the end counts as a renewal
const DEFAULT_RENEWAL_RATE = 0.7;
const MIN_RATE_SAMPLES = 5;
const AVG_WINDOW_DAYS = 30;

export interface RenewalItem {
  player: Player;
  plan: string;
  endDate: string;
  paid: number;
  cost: number;
  overdue: boolean; // already ended (within the last OVERDUE_WINDOW_DAYS days)
  days: number; // days late (overdue) or days left
  estimated: boolean; // package counted by sessions: end date guessed from the player's attendance pace
  weight: number; // overdue players: chance spread over the next OVERDUE_WINDOW_DAYS days, so only the days left in the month count
}

export interface MonthForecast {
  monthKey: string;
  daysInMonth: number;
  dayOfMonth: number;
  remainingDays: number; // days after today
  actual: { revenue: number; cost: number; expenses: number; profit: number };
  renewalRate: number; // 0..1
  renewalRateSamples: number;
  renewals: RenewalItem[];
  renewalsNet: number; // sum(paid - cost) of all due renewals (if everyone renews)
  renewalsExpected: number; // renewalsNet × renewalRate
  dailyNet: number; // average net per day from single sessions / extras (last 30 days)
  sessionDaysLeft: number; // remaining days, plus today when nothing was recorded today yet
  dailyExpected: number; // dailyNet × sessionDaysLeft
  expectedProfit: number;
  minProfit: number; // nothing more comes in
  maxProfit: number; // every due renewal renews
  lastMonth: { key: string; profit: number };
}

const monthDays = (monthKey: string) => {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

const realPlayers = (players: Player[]) => players.filter(p => !p.isSystem);

/** Share of finished packages that were followed by a new package (renewal rate). */
export function renewalRate(players: Player[], today = localToday()): { rate: number; samples: number } {
  let samples = 0;
  let renewed = 0;
  realPlayers(players).forEach(p => {
    const pk = (p.history || [])
      .filter(h => h && h.date && isPackageType(h.subType))
      .sort((a, b) => packageStart(a).localeCompare(packageStart(b)));
    pk.forEach((h, i) => {
      const end = addOneMonth(packageStart(h));
      const decided = addDays(end, RENEW_GRACE_DAYS);
      if (decided > today || diffDays(end, today) > RATE_WINDOW_DAYS + RENEW_GRACE_DAYS) return;
      samples++;
      const next = pk[i + 1];
      if (next && packageStart(next) <= decided) renewed++;
    });
  });
  if (samples < MIN_RATE_SAMPLES) return { rate: DEFAULT_RENEWAL_RATE, samples };
  return { rate: renewed / samples, samples };
}

export function computeMonthForecast(players: Player[], settings: AppSettings, today = localToday()): MonthForecast {
  const monthKey = today.slice(0, 7);
  const daysInMonth = monthDays(monthKey);
  const dayOfMonth = Number(today.slice(8, 10));
  const monthEnd = `${monthKey}-${String(daysInMonth).padStart(2, '0')}`;
  const remainingDays = daysInMonth - dayOfMonth;

  // 1. Already in this month (same as the top profit card)
  const totals = computeMonthlyTotals(players, settings);
  const m = totals[monthKey] || { revenue: 0, cost: 0, expenses: 0, profit: 0 };
  const actual = { revenue: m.revenue, cost: m.cost, expenses: m.expenses, profit: m.profit };

  // 2. Renewals due before the month ends
  const overdueWeight = Math.min(1, (remainingDays + 1) / OVERDUE_WINDOW_DAYS);
  const renewals: RenewalItem[] = [];
  realPlayers(players)
    .filter(p => !p.isDeleted)
    .forEach(p => {
      const a = analyzePlayer(p, settings, today);
      const st = a.status;
      if (!st.hasSubscription || st.isSingle || !st.endDate) return;
      if (a.prepaidQueue.length > 0) return; // already paid the next package in advance
      const sub: Partial<HistoryEntry> = a.currentSub || {};
      const paid = sub.paid ?? p.paid ?? 0;
      const cost = sub.cost ?? p.cost ?? 0;
      if (paid <= 0) return;
      if (st.isExpired) {
        if (st.days > OVERDUE_WINDOW_DAYS) return; // gone, not a renewal anymore
        renewals.push({ player: p, plan: sub.subType || p.subType || '', endDate: st.endDate, paid, cost, overdue: true, days: st.days, estimated: false, weight: overdueWeight });
      } else {
        let endDate = st.endDate;
        let estimated = false;
        if (st.endMode === 'sessions' && sub.date) {
          // Sessions package: the month date is only a guess. Use the player's own pace instead.
          const start = packageStart(sub as HistoryEntry);
          const daysSoFar = Math.max(1, diffDays(start, today) + 1);
          const left = Math.max(0, st.totalSessions - st.usedSessions);
          const perDay = st.usedSessions > 0 ? st.usedSessions / daysSoFar : st.totalSessions / 30;
          endDate = addDays(today, Math.ceil(left / perDay));
          estimated = true;
        }
        if (endDate > monthEnd) return;
        renewals.push({ player: p, plan: sub.subType || p.subType || '', endDate, paid, cost, overdue: false, days: Math.max(0, diffDays(today, endDate)), estimated, weight: 1 });
      }
    });
  renewals.sort((x, y) => x.endDate.localeCompare(y.endDate));
  const { rate, samples } = renewalRate(players, today);
  const renewalsNet = renewals.reduce((s, r) => s + r.paid - r.cost, 0);
  const renewalsExpected = renewals.reduce((s, r) => s + (r.paid - r.cost) * rate * r.weight, 0);

  // 3. Single sessions / extras: real daily average over the last 30 calendar days (empty days count as 0)
  const from = addDays(today, -(AVG_WINDOW_DAYS - 1));
  let rev = 0;
  let cost = 0;
  let recordedToday = false;
  realPlayers(players).forEach(p => {
    (p.history || []).forEach(h => {
      if (!h || !h.date || h.date < from || h.date > today || isPackageType(h.subType)) return;
      if (h.date === today) recordedToday = true;
      rev += h.paid || 0;
      cost += h.cost || 0;
    });
    const a = analyzePlayer(p, settings, today);
    a.attendance.forEach((info, d) => {
      if (d >= from && d <= today) cost += info.charge;
    });
  });
  const dailyNet = (rev - cost) / AVG_WINDOW_DAYS;
  const sessionDaysLeft = remainingDays + (recordedToday ? 0 : 1);
  const dailyExpected = dailyNet * sessionDaysLeft;

  const [y, mo] = monthKey.split('-').map(Number);
  const prevKey = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;

  const round = Math.round;
  return {
    monthKey,
    daysInMonth,
    dayOfMonth,
    remainingDays,
    actual,
    renewalRate: rate,
    renewalRateSamples: samples,
    renewals,
    renewalsNet: round(renewalsNet),
    renewalsExpected: round(renewalsExpected),
    dailyNet: round(dailyNet),
    sessionDaysLeft,
    dailyExpected: round(dailyExpected),
    expectedProfit: round(actual.profit + renewalsExpected + dailyExpected),
    minProfit: round(actual.profit),
    maxProfit: round(actual.profit + renewalsNet + Math.max(0, dailyExpected)),
    lastMonth: { key: prevKey, profit: round(totals[prevKey]?.profit || 0) },
  };
}
