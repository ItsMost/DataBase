import { describe, it, expect } from 'vitest';
import type { Player, HistoryEntry, AppSettings } from '../../types';
import { computeMonthForecast, renewalRate } from '../forecast';
import { getSettings, DEFAULT_SETTINGS, SINGLE_SESSION } from '../subscription';

const settings: AppSettings = { ...getSettings([]), ...DEFAULT_SETTINGS, v2From: '2026-01-01' };
let ts = 1;
const entry = (date: string, subType: string, paid: number, cost: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  date, subType, paid, cost, desc: subType, timestamp: ts++, endMode: 'month', ...extra,
});
const player = (id: string, p: Partial<Player>): Player => ({ id, name: id, attendance: [], history: [], ...p });
const TODAY = '2026-11-20';

describe('renewal rate', () => {
  it('learns from finished packages, default 70% with too few samples', () => {
    expect(renewalRate([], TODAY)).toEqual({ rate: 0.7, samples: 0 });
    const ps = ['a', 'b', 'c', 'd', 'e'].map((id, i) =>
      player(id, {
        history: [
          entry('2026-07-01', '8 حصص', 800, 480),
          ...(i < 4 ? [entry('2026-08-03', '8 حصص', 800, 480)] : []),
        ],
      })
    );
    // July packages: 4 of 5 renewed. August packages of a-d ended 3 Sep, none renewed.
    expect(renewalRate(ps, TODAY)).toEqual({ rate: 4 / 9, samples: 9 });
  });
});

describe('end of month forecast', () => {
  const players: Player[] = [
    // paid this month, ends next month -> not a renewal this month
    player('A', { subType: '12 حصة', startDate: '2026-11-05', paid: 1200, cost: 720, history: [entry('2026-11-05', '12 حصة', 1200, 720)] }),
    // ends 25 Nov -> renewal due this month
    player('B', { subType: '8 حصص', startDate: '2026-10-25', paid: 800, cost: 480, history: [entry('2026-10-25', '8 حصص', 800, 480)] }),
    // ended 12 Nov (8 days ago) -> overdue, still counted
    player('C', { subType: '8 حصص', startDate: '2026-10-12', paid: 800, cost: 480, history: [entry('2026-10-12', '8 حصص', 800, 480)] }),
    // ended 1 Oct -> gone, not counted
    player('D', { subType: '8 حصص', startDate: '2026-09-01', paid: 800, cost: 480, history: [entry('2026-09-01', '8 حصص', 800, 480)] }),
    // single sessions: 3 in the last 30 days (100 paid, 60 gym each)
    player('E', {
      subType: SINGLE_SESSION, startDate: '2026-11-10',
      attendance: ['2026-10-25', '2026-11-01', '2026-11-10'],
      history: ['2026-10-25', '2026-11-01', '2026-11-10'].map(d => entry(d, SINGLE_SESSION, 100, 60)),
    }),
    player('sys_expenses', { isSystem: true, history: [entry('2026-11-02', 'مصروف', 0, 150)] }),
  ];
  const f = computeMonthForecast(players, settings, TODAY);

  it('starts from what is already in the month (same as the top card)', () => {
    expect(f.actual.revenue).toBe(1200 + 200);
    expect(f.actual.cost).toBe(720 + 120);
    expect(f.actual.expenses).toBe(150);
    expect(f.actual.profit).toBe(1400 - 840 - 150);
    expect(f.minProfit).toBe(410);
  });

  it('counts only renewals due before month end (and recently expired ones)', () => {
    expect(f.renewals.map(r => [r.player.id, r.overdue])).toEqual([['C', true], ['B', false]]);
    expect(f.renewalsNet).toBe(640);
    // B is due (full weight); C is already late: 11 of 14 days left in the month
    expect(f.renewalsExpected).toBe(Math.round(320 * f.renewalRate * (11 / 14) + 320 * f.renewalRate));
  });

  it('single sessions use a real 30-day daily average for the remaining days only', () => {
    expect(f.remainingDays).toBe(10);
    expect(f.dailyNet).toBe(Math.round((300 - 180) / 30)); // 4 per day
    expect(f.sessionDaysLeft).toBe(11); // nothing recorded today yet, so today counts too
    expect(f.dailyExpected).toBe(Math.round(4 * f.sessionDaysLeft));
  });

  it('expected = actual + expected renewals + remaining days, between min and max', () => {
    expect(f.expectedProfit).toBe(Math.round(410 + 320 * f.renewalRate * (11 / 14 + 1) + 44));
    expect(f.maxProfit).toBe(410 + 640 + 44);
    expect(f.expectedProfit).toBeGreaterThanOrEqual(f.minProfit);
    expect(f.expectedProfit).toBeLessThanOrEqual(f.maxProfit);
    expect(f.lastMonth.key).toBe('2026-10');
  });
});

describe('sessions packages: end date from the player pace', () => {
  const sess = (id: string, start: string, att: string[]) =>
    player(id, {
      subType: '8 حصص', startDate: start, paid: 800, cost: 480, endMode: 'sessions', attendance: att,
      history: [entry(start, '8 حصص', 800, 480, { endMode: 'sessions' })],
    });
  // F: started 1 Oct, only 6 of 8 used in 51 days -> 2 left at ~0.12/day -> mid December, not this month
  const F = sess('F', '2026-10-01', ['2026-10-02', '2026-10-09', '2026-10-16', '2026-10-23', '2026-10-30', '2026-11-06']);
  // G: started 1 Nov, 7 of 8 used in 20 days -> 1 left -> ends in ~3 days
  const G = sess('G', '2026-11-01', ['2026-11-02', '2026-11-05', '2026-11-08', '2026-11-11', '2026-11-14', '2026-11-17', '2026-11-19']);
  const f = computeMonthForecast([F, G], settings, TODAY);

  it('only counts the one that will really finish this month', () => {
    expect(f.renewals.map(r => r.player.id)).toEqual(['G']);
    expect(f.renewals[0]).toMatchObject({ endDate: '2026-11-23', estimated: true, days: 3 });
  });
});
