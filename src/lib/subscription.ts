/**
 * Single source of truth for subscriptions and gym money.
 *
 * Words used here:
 *  - paid  = what the player paid the coach.
 *  - cost  = what the coach pays the gym / place.
 *  - "extra session" = an attendance not covered by a package and not paid as a single session.
 *    The coach pays the gym for it out of pocket; the player owes it.
 *
 * History rule: attendances BEFORE settings.v2From are charged with the exact old
 * calculation (legacyAttendanceCharge), so past months never change.
 *
 * Pure functions only (no React, no database) so they can be unit-tested.
 */
import type {
  Player,
  HistoryEntry,
  AppSettings,
  EndMode,
} from '../types';

import {
  SINGLE_SESSION,
  EXTRA_PAYMENT,
  SETTINGS_ID,
  EXPENSES_ID,
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INACTIVE_DAYS,
  DEFAULT_REMINDER_TEMPLATE,
  DEFAULT_RECEIPT_TEMPLATE,
  DEFAULT_GYM_RATE,
  DEFAULT_DISCOUNT_THRESHOLD,
  DEFAULT_DISCOUNT_TIERS,
  ATTEND_ONLY_TYPES,
} from './constants';
import {
  localToday,
  diffDays,
  addDays,
  addOneMonth,
  formatDate,
} from './dates';

// Re-exported so existing imports keep working; the single definitions live in constants.ts / dates.ts.
export {
  SINGLE_SESSION,
  EXTRA_PAYMENT,
  ATTEND_ONLY_TYPES,
  SETTINGS_ID,
  DEFAULT_PLACE,
  OTHER_EXPENSE,
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_INACTIVE_DAYS,
  DEFAULT_REMINDER_TEMPLATE,
  DEFAULT_RECEIPT_TEMPLATE,
} from './constants';
export { localToday, diffDays, addDays, addOneMonth, formatDate } from './dates';

// The old calculation always used 60 (kept fixed so past months never change).
const LEGACY_GYM_RATE = 60;

export const DEFAULT_SETTINGS: AppSettings = {
  gymRates: [{ from: '2000-01-01', rate: DEFAULT_GYM_RATE }],
  discountThreshold: DEFAULT_DISCOUNT_THRESHOLD,
  discountTiers: DEFAULT_DISCOUNT_TIERS,
};

// ---------------------------------------------------------------------------
// Packages & settings
// ---------------------------------------------------------------------------

/** Number of sessions in a subscription type ("12 حصة" -> 12, single -> 1, others -> 0). */
export function getSessionCount(subType?: string): number {
  if (!subType) return 0;
  if (subType === SINGLE_SESSION) return 1;
  const m = subType.match(/^(\d+)\s*حص/);
  return m ? parseInt(m[1], 10) : 0;
}

export function isPackageType(subType?: string): boolean {
  return !!subType && subType !== SINGLE_SESSION && subType !== EXTRA_PAYMENT && getSessionCount(subType) > 0;
}

export function getSettings(players: Player[]): AppSettings {
  const rec = players.find(p => p.id === SETTINGS_ID)?.settings;
  if (!rec) {
    return {
      ...DEFAULT_SETTINGS,
      inactiveAfterDays: DEFAULT_INACTIVE_DAYS,
      waReminderTemplate: DEFAULT_REMINDER_TEMPLATE,
      waReceiptTemplate: DEFAULT_RECEIPT_TEMPLATE,
      expenseCategories: DEFAULT_EXPENSE_CATEGORIES,
    };
  }
  return {
    gymRates: rec.gymRates && rec.gymRates.length > 0 ? rec.gymRates : DEFAULT_SETTINGS.gymRates,
    discountThreshold: rec.discountThreshold ?? DEFAULT_SETTINGS.discountThreshold,
    discountTiers: rec.discountTiers ?? DEFAULT_SETTINGS.discountTiers,
    v2From: rec.v2From,
    inactiveAfterDays: rec.inactiveAfterDays ?? DEFAULT_INACTIVE_DAYS,
    waReminderTemplate: rec.waReminderTemplate || DEFAULT_REMINDER_TEMPLATE,
    waReceiptTemplate: rec.waReceiptTemplate || DEFAULT_RECEIPT_TEMPLATE,
    expenseCategories: rec.expenseCategories && rec.expenseCategories.length > 0 ? rec.expenseCategories : DEFAULT_EXPENSE_CATEGORIES,
  };
}

/** Gym share per session that applied on a given date. */
export function gymRateAt(settings: AppSettings, dateStr: string): number {
  let rate = settings.gymRates[0]?.rate ?? LEGACY_GYM_RATE;
  [...settings.gymRates]
    .sort((a, b) => a.from.localeCompare(b.from))
    .forEach(r => {
      if (r.from <= dateStr) rate = r.rate;
    });
  return rate;
}

export function currentGymRate(settings: AppSettings): number {
  return gymRateAt(settings, localToday());
}

/** Suggested gym/place money for a payment. The coach can always change it. */
export function suggestGymCost(settings: AppSettings, subType: string, paid: number, dateStr = localToday()): number {
  const rate = gymRateAt(settings, dateStr);
  if (subType === SINGLE_SESSION || ATTEND_ONLY_TYPES.includes(subType)) return rate;
  const sessions = getSessionCount(subType);
  if (sessions <= 0) return 0;
  if (paid >= settings.discountThreshold) {
    const tier = settings.discountTiers.find(t => t.sessions === sessions);
    if (tier) return tier.cost;
  }
  return sessions * rate;
}

/** Cutoff for the new rules; before it the old calculation is used. */
export function getV2From(settings: AppSettings): string {
  return settings.v2From || localToday();
}

// ---------------------------------------------------------------------------
// Old calculation (kept byte-for-byte in behaviour for dates before v2From)
// ---------------------------------------------------------------------------

export function legacyIsCoveredByMonthly(history: HistoryEntry[], attDate: string): HistoryEntry | null {
  const pastHistories = history
    .filter(h => h.date <= attDate && h.subType !== EXTRA_PAYMENT)
    .sort((a, b) => b.date.localeCompare(a.date));
  if (pastHistories.length > 0 && pastHistories[0].subType !== SINGLE_SESSION) {
    const start = new Date(pastHistories[0].date);
    const end = new Date(start);
    end.setMonth(end.getMonth() + 1);
    const att = new Date(attDate);
    if (att <= end) return pastHistories[0];
  }
  return null;
}

export function legacyAttendanceCharge(history: HistoryEntry[], attDate: string): number {
  const hasPaidDailyToday = history.some(h => h.date === attDate && h.subType === SINGLE_SESSION);
  const isMonthly = !!legacyIsCoveredByMonthly(history, attDate);
  return !isMonthly && !hasPaidDailyToday ? LEGACY_GYM_RATE : 0;
}

// ---------------------------------------------------------------------------
// Per-player analysis
// ---------------------------------------------------------------------------

export type AttendanceKind = 'single' | 'package' | 'extra';

export interface AttendanceInfo {
  kind: AttendanceKind;
  sub?: HistoryEntry; // package that covers it (kind === 'package')
  sessionNumber?: number; // 1-based number inside that package
  charge: number; // gym money counted for this attendance in reports
}

export interface SubscriptionStatus {
  hasSubscription: boolean;
  isSingle: boolean;
  isExpired: boolean;
  endMode: EndMode | null;
  totalSessions: number; // package size (0 if none)
  usedSessions: number; // sessions used from the package
  extraSessions: number; // attended beyond the package (current subscription)
  attendedInSub: number; // used + extra -> "حضر 15 من 12"
  days: number; // expired: days since it ended; active: days left (estimate for 'sessions')
  endDateStr: string; // dd/mm/yyyy or '-'
  endDate: string | null;
}

export interface PlayerBalance {
  extraDates: string[]; // unsettled extra sessions, oldest first
  extraCount: number;
  gymAdvanced: number; // gym money the coach already paid for them
  oldestDate: string | null;
}

export interface PlayerAnalysis {
  attendance: Map<string, AttendanceInfo>;
  status: SubscriptionStatus;
  balance: PlayerBalance;
  currentSub: HistoryEntry | null;
  // Packages paid in advance that have not started yet (wait for the current one to end)
  prepaidQueue: HistoryEntry[];
}

const cache = new WeakMap<Player, { key: string; value: PlayerAnalysis }>();

function settingsKey(settings: AppSettings, today: string) {
  return JSON.stringify(settings) + '|' + today;
}

/** Day a package starts counting sessions (coverFrom on a full renewal, else the payment day). */
export function packageStart(h: HistoryEntry): string {
  return h.coverFrom || h.date;
}

function sortPackages(a: HistoryEntry, b: HistoryEntry) {
  return packageStart(a).localeCompare(packageStart(b)) || (a.timestamp || 0) - (b.timestamp || 0);
}

export function analyzePlayer(player: Player, settings: AppSettings, today = localToday()): PlayerAnalysis {
  const key = settingsKey(settings, today);
  const hit = cache.get(player);
  if (hit && hit.key === key) return hit.value;

  const history = (player.history || []).filter(h => h && h.date);
  const v2From = getV2From(settings);
  const attendanceDates = [...new Set((player.attendance || []).filter(Boolean))].sort();
  const singleDates = new Set(history.filter(h => h.subType === SINGLE_SESSION).map(h => h.date));

  const absorbed = new Map<string, number>();
  const settled = new Set<string>();
  history.forEach(h => {
    h.absorbedExtras?.forEach(x => {
      absorbed.set(x.date, x.gym);
      settled.add(x.date);
    });
    h.settledExtras?.forEach(d => settled.add(d));
  });

  const packages = history.filter(h => isPackageType(h.subType)).sort(sortPackages);

  // Which package covers each attendance (new rules)
  const covered = new Map<string, { sub: HistoryEntry; n: number }>();
  const extraSet = new Set<string>();
  const extrasBySub = new Map<HistoryEntry, string[]>();
  const usedBySub = new Map<HistoryEntry, string[]>();

  // A prepaid package starts on the first session it covers (not on the payment day).
  const effectiveStart = (sub: HistoryEntry): string | null =>
    sub.prepaid ? (usedBySub.get(sub)?.[0] ?? extrasBySub.get(sub)?.[0] ?? null) : packageStart(sub);
  // Package used up (sessions) or out of time (month) on date `a`.
  const isDone = (sub: HistoryEntry, a: string): boolean => {
    if ((usedBySub.get(sub)?.length || 0) >= getSessionCount(sub.subType)) return true;
    const s = effectiveStart(sub);
    return (sub.endMode || 'sessions') === 'month' && !!s && a > addOneMonth(s);
  };

  attendanceDates.forEach(a => {
    if (singleDates.has(a)) return;
    let idx = -1;
    for (let i = 0; i < packages.length; i++) {
      if (packageStart(packages[i]) <= a) idx = i;
    }
    // A prepaid package waits while the one before it still has sessions / time.
    while (idx > 0 && packages[idx].prepaid && !isDone(packages[idx - 1], a)) idx--;
    if (idx === -1) {
      extraSet.add(a);
      return;
    }
    const sub = packages[idx];
    const size = getSessionCount(sub.subType);
    const mode: EndMode = sub.endMode || 'sessions';
    const used = usedBySub.get(sub) || [];
    const inTime = mode === 'sessions' || a <= addOneMonth(effectiveStart(sub) ?? a);
    if (inTime && used.length < size) {
      used.push(a);
      usedBySub.set(sub, used);
      covered.set(a, { sub, n: used.length });
    } else {
      extraSet.add(a);
      extrasBySub.set(sub, [...(extrasBySub.get(sub) || []), a]);
    }
  });

  const chargeFor = (a: string): number => {
    if (absorbed.has(a)) return absorbed.get(a)!;
    if (a < v2From) return legacyAttendanceCharge(history, a);
    if (singleDates.has(a)) return 0;
    return extraSet.has(a) ? gymRateAt(settings, a) : 0;
  };

  const attendance = new Map<string, AttendanceInfo>();
  attendanceDates.forEach(a => {
    const charge = chargeFor(a);
    if (singleDates.has(a)) {
      attendance.set(a, { kind: 'single', charge });
    } else if (a < v2From && !absorbed.has(a)) {
      // Before the cutoff, display follows the old rule too.
      const legacySub = legacyIsCoveredByMonthly(history, a);
      if (legacySub && isPackageType(legacySub.subType)) {
        const n = attendanceDates.filter(d => d >= legacySub.date && d <= a && !singleDates.has(d)).length;
        attendance.set(a, { kind: 'package', sub: legacySub, sessionNumber: n, charge });
      } else {
        attendance.set(a, { kind: 'extra', charge });
      }
    } else if (covered.has(a)) {
      const c = covered.get(a)!;
      attendance.set(a, { kind: 'package', sub: c.sub, sessionNumber: c.n, charge });
    } else {
      attendance.set(a, { kind: 'extra', charge });
    }
  });

  // ----- current subscription status -----
  let currentSub: HistoryEntry | null = null;
  if (player.subType && player.startDate) {
    if (isPackageType(player.subType)) {
      currentSub =
        [...packages].reverse().find(
          h => h.subType === player.subType && (packageStart(h) === player.startDate || effectiveStart(h) === player.startDate)
        ) ||
        [...packages].reverse().find(h => !h.prepaid) ||
        packages[packages.length - 1] ||
        null;
      // Move on to a prepaid package once it started, or once the current one is finished.
      let ci = currentSub ? packages.indexOf(currentSub) : -1;
      while (ci >= 0 && ci + 1 < packages.length && packages[ci + 1].prepaid) {
        const next = packages[ci + 1];
        if (effectiveStart(next) || isDone(packages[ci], today)) ci++;
        else break;
      }
      if (ci >= 0) currentSub = packages[ci];
      if (!currentSub) {
        currentSub = {
          date: player.startDate,
          subType: player.subType,
          paid: player.paid || 0,
          cost: player.cost || 0,
          desc: player.subType,
          timestamp: 0,
          endMode: player.endMode,
        };
      }
    }
  }

  let status: SubscriptionStatus;
  if (!player.subType || !player.startDate) {
    status = {
      hasSubscription: false, isSingle: false, isExpired: true, endMode: null,
      totalSessions: 0, usedSessions: 0, extraSessions: 0, attendedInSub: 0,
      days: 0, endDateStr: '-', endDate: null,
    };
  } else if (player.subType === SINGLE_SESSION) {
    const end = addDays(player.startDate, 1);
    const isExpired = today > end;
    status = {
      hasSubscription: true, isSingle: true, isExpired, endMode: null,
      totalSessions: 1, usedSessions: 1, extraSessions: 0, attendedInSub: 1,
      days: isExpired ? diffDays(end, today) : 0, endDateStr: formatDate(end), endDate: end,
    };
  } else if (currentSub) {
    const size = getSessionCount(currentSub.subType);
    const mode: EndMode = currentSub.endMode || player.endMode || 'sessions';
    const used = usedBySub.get(currentSub) || [];
    const extras = extrasBySub.get(currentSub) || [];
    const monthEnd = addOneMonth(effectiveStart(currentSub) ?? today);
    const finished = used.length >= size;
    let endDate: string;
    let isExpired: boolean;
    if (mode === 'sessions') {
      endDate = finished ? used[size - 1] : monthEnd; // monthEnd is only an estimate while active
      isExpired = finished;
    } else {
      endDate = finished && used[size - 1] < monthEnd ? used[size - 1] : monthEnd;
      isExpired = finished || today > monthEnd;
    }
    status = {
      hasSubscription: true, isSingle: false, isExpired, endMode: mode,
      totalSessions: size, usedSessions: used.length, extraSessions: extras.length,
      attendedInSub: used.length + extras.length,
      days: isExpired ? Math.max(0, diffDays(endDate, today)) : Math.max(0, diffDays(today, endDate)),
      endDateStr: formatDate(endDate), endDate,
    };
  } else {
    status = {
      hasSubscription: false, isSingle: false, isExpired: true, endMode: null,
      totalSessions: 0, usedSessions: 0, extraSessions: 0, attendedInSub: 0,
      days: 0, endDateStr: '-', endDate: null,
    };
  }

  // ----- balance: unsettled extra sessions since the latest payment -----
  // (a prepaid package that has not started yet does not open a new window)
  const windowStart = history
    .filter(h => h.subType !== EXTRA_PAYMENT)
    .map(h => (h.prepaid ? effectiveStart(h) : isPackageType(h.subType) ? packageStart(h) : h.date))
    .filter((d): d is string => !!d)
    .sort()
    .pop() || '';
  const extraDates = [...extraSet].filter(a => a >= windowStart && !settled.has(a)).sort();
  const balance: PlayerBalance = {
    extraDates,
    extraCount: extraDates.length,
    gymAdvanced: extraDates.reduce((sum, a) => sum + chargeFor(a), 0),
    oldestDate: extraDates[0] || null,
  };

  const ci = currentSub ? packages.indexOf(currentSub) : -1;
  const prepaidQueue = packages.filter((h, i) => i > ci && h.prepaid && !effectiveStart(h));
  const value: PlayerAnalysis = { attendance, status, balance, currentSub, prepaidQueue };
  cache.set(player, { key, value });
  return value;
}

/** Gym money counted for one attendance (same number everywhere). */
export function attendanceCharge(player: Player, dateStr: string, settings: AppSettings): number {
  return analyzePlayer(player, settings).attendance.get(dateStr)?.charge ?? 0;
}

// ---------------------------------------------------------------------------
// Monthly totals (top profit card + record month)
// ---------------------------------------------------------------------------

export interface MonthTotals {
  revenue: number;
  cost: number;
  expenses: number;
  profit: number;
}

export function computeMonthlyTotals(players: Player[], settings: AppSettings): Record<string, MonthTotals> {
  const stats: Record<string, MonthTotals> = {};
  const get = (key: string) => (stats[key] ||= { revenue: 0, cost: 0, expenses: 0, profit: 0 });

  players.forEach(p => {
    if (p.isSystem) {
      if (p.id !== EXPENSES_ID) return;
      p.history?.forEach(h => {
        if (!h.date) return;
        const parts = h.date.split('-');
        if (parts.length < 2) return;
        const s = get(`${parts[0]}-${parts[1]}`);
        s.expenses += h.cost || 0;
        s.profit -= h.cost || 0;
      });
      return;
    }

    p.history?.forEach(h => {
      if (!h.date) return;
      const parts = h.date.split('-');
      if (parts.length < 2) return;
      const s = get(`${parts[0]}-${parts[1]}`);
      s.revenue += h.paid || 0;
      s.cost += h.cost || 0;
      s.profit += (h.paid || 0) - (h.cost || 0);
    });

    const analysis = analyzePlayer(p, settings);
    p.attendance?.forEach(a => {
      if (!a) return;
      const parts = a.split('-');
      if (parts.length < 2) return;
      const s = get(`${parts[0]}-${parts[1]}`);
      const charge = analysis.attendance.get(a)?.charge ?? 0;
      s.cost += charge;
      s.profit -= charge;
    });
  });

  return stats;
}
