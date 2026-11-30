import { describe, it, expect } from 'vitest';
import type { Player, HistoryEntry } from '../../types';
import { computeCommitment, computePlanBreakdown, availableMonths, monthElapsedFraction } from '../commitment';
import { SINGLE_SESSION } from '../constants';

let ts = 1;
const entry = (date: string, subType: string, paid: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  date, subType, paid, cost: 0, desc: subType, timestamp: ts++, ...extra,
});
const player = (id: string, p: Partial<Player>): Player => ({ id, name: id, attendance: [], history: [], ...p });

const players: Player[] = [
  player('A', { history: [entry('2026-10-01', '12 حصة', 1200)], attendance: ['2026-10-02', '2026-10-04', '2026-10-06', '2026-10-08', '2026-10-10', '2026-10-12', '2026-10-14', '2026-10-16', '2026-10-18', '2026-10-20', '2026-10-22'] }),
  player('B', { history: [entry('2026-10-05', '8 حصص', 800)], attendance: ['2026-10-06', '2026-10-09'] }),
  player('C', { history: [entry('2026-10-03', '8 حصص', 800), entry('2026-10-25', '8 حصص', 800)], attendance: [] }),
  player('D', { history: [entry('2026-10-07', SINGLE_SESSION, 100)], attendance: ['2026-10-07'] }),
  player('E', { history: [entry('2026-10-01', '16 حصة', 1600)], isDeleted: true, attendance: ['2026-10-02'] }),
  player('sys', { isSystem: true, history: [entry('2026-10-01', '12 حصة', 1)] }),
];

describe('monthly commitment', () => {
  const rows = computeCommitment(players, '2026-10', '2026-11-30');
  const byId = Object.fromEntries(rows.map(r => [r.player.id, r]));

  it('compares attendance with the package size for a finished month', () => {
    expect(byId.A).toMatchObject({ plan: '12 حصة', attended: 11, expected: 12, percent: 92 });
    expect(byId.B).toMatchObject({ plan: '8 حصص', attended: 2, expected: 7, percent: 29 }); // started 5 Oct: 27 of its 31 days in October
  });

  it('uses the latest package of the month', () => {
    expect(byId.C).toMatchObject({ plan: '8 حصص', attended: 0, expected: 9, percent: 0 }); // renewal mid-month adds its share
  });

  it('single-session players have no percentage; deleted and system records are skipped', () => {
    expect(byId.D).toMatchObject({ plan: SINGLE_SESSION, attended: 1, percent: null });
    expect(byId.E).toBeUndefined();
    expect(byId.sys).toBeUndefined();
  });

  it('lowest commitment comes first, no-package players last', () => {
    expect(rows.map(r => r.player.id)).toEqual(['C', 'B', 'A', 'D']);
  });

  it('a package from last month still counts in the next month while running', () => {
    const r = computeCommitment(players, '2026-11', '2026-11-30');
    expect(r.find(x => x.player.id === 'C')?.plan).toBe('8 حصص'); // paid 25 Oct
    expect(r.find(x => x.player.id === 'A')).toBeUndefined(); // ended 1 Nov, no attendance
  });

  it('pro-rates the expected sessions in the running month', () => {
    expect(monthElapsedFraction('2026-10', '2026-11-15')).toBe(1);
    expect(monthElapsedFraction('2026-11', '2026-11-15')).toBe(0.5);
    const r = computeCommitment(players, '2026-10', '2026-10-16');
    expect(r.find(x => x.player.id === 'A')).toMatchObject({ expected: 6, attended: 11 });
  });
});

describe('plans paid in a month', () => {
  it('counts 8 / 12 sessions packages and lists who paid', () => {
    const g = computePlanBreakdown(players, '2026-10');
    expect(g.map(x => [x.plan, x.count])).toEqual([['8 حصص', 3], ['12 حصة', 1]]);
    const eight = g[0];
    expect(eight.players.map(p => [p.player.id, p.times])).toEqual([['B', 1], ['C', 2]]);
    expect(eight.revenue).toBe(2400);
  });

  it('lists months with data, newest first', () => {
    expect(availableMonths(players, '2026-11-30')).toEqual(['2026-11', '2026-10']);
  });
});
