/**
 * "الالتزام" tab: each player's attendance in a month against their package,
 * and how many 8 / 12 / 16 ... packages were paid that month (and by whom).
 * Read only — nothing here saves or deletes data.
 */
import React, { useMemo, useState } from 'react';
import type { Player } from '../types';
import { MONTH_NAMES } from '../lib/constants';
import { localToday } from '../lib/dates';
import {
  computeCommitment,
  computePlanBreakdown,
  availableMonths,
  monthElapsedFraction,
  NO_PLAN,
  type CommitmentRow,
} from '../lib/commitment';

interface CommitmentSectionProps {
  players: Player[];
  onOpenHistory: (id: string) => void;
}

const monthLabel = (key: string) => {
  const [y, m] = key.split('-');
  return `${MONTH_NAMES[Number(m) - 1] || m} ${y}`;
};

type Level = 'good' | 'mid' | 'low' | 'none';
const levelOf = (r: CommitmentRow): Level =>
  r.percent === null ? 'none' : r.percent >= 80 ? 'good' : r.percent >= 50 ? 'mid' : 'low';

const LEVEL_STYLE: Record<Level, { text: string; bar: string; label: string }> = {
  good: { text: 'text-success', bar: 'bg-emerald-500', label: 'ملتزم' },
  mid: { text: 'text-amber-400', bar: 'bg-amber-500', label: 'متوسط' },
  low: { text: 'text-danger', bar: 'bg-red-500', label: 'ضعيف' },
  none: { text: 'text-muted', bar: 'bg-slate-500', label: 'بدون باقة' },
};

export const CommitmentSection: React.FC<CommitmentSectionProps> = ({ players, onOpenHistory }) => {
  const today = localToday();
  const months = useMemo(() => availableMonths(players, today), [players, today]);
  const [monthKey, setMonthKey] = useState(today.slice(0, 7));
  const [planFilter, setPlanFilter] = useState('All');
  const [levelFilter, setLevelFilter] = useState<'All' | Level>('All');
  const [openPlan, setOpenPlan] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const rows = useMemo(() => computeCommitment(players, monthKey, today), [players, monthKey, today]);
  const plans = useMemo(() => computePlanBreakdown(players, monthKey), [players, monthKey]);
  const isRunningMonth = monthElapsedFraction(monthKey, today) < 1;

  const withPackage = rows.filter(r => r.percent !== null);
  const avg = withPackage.length
    ? Math.round(withPackage.reduce((s, r) => s + Math.min(r.percent!, 100), 0) / withPackage.length)
    : 0;
  const counts = {
    good: rows.filter(r => levelOf(r) === 'good').length,
    mid: rows.filter(r => levelOf(r) === 'mid').length,
    low: rows.filter(r => levelOf(r) === 'low').length,
  };
  const totalPackages = plans.reduce((s, g) => s + g.count, 0);
  const planNames = [...new Set(rows.map(r => r.plan))];

  const q = search.trim().toLowerCase();
  const matches = (p: Player) =>
    !q || (p.name || '').toLowerCase().includes(q) || String(p.number ?? '').includes(q);
  const visible = rows.filter(
    r =>
      matches(r.player) &&
      (planFilter === 'All' || r.plan === planFilter) &&
      (levelFilter === 'All' || levelOf(r) === levelFilter)
  );

  return (
    <div className="space-y-6 pb-8">
      {/* Month picker */}
      <div className="card-bg rounded-lg p-4 border-t-2 border-primary flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-primary glow-text">📊 التزام اللاعيبة والاشتراكات</h2>
          <p className="text-[11px] text-muted mt-1">
            {isRunningMonth
              ? 'الشهر لسه شغال: المطلوب محسوب على قد الأيام اللي فاتت من الشهر.'
              : 'الحضور في الشهر قصاد عدد حصص الباقة.'}
          </p>
        </div>
        <select
          value={monthKey}
          onChange={e => {
            setMonthKey(e.target.value);
            setOpenPlan(null);
          }}
          className="input-bg rounded-lg px-3 py-2 text-sm border border-theme font-bold"
        >
          {months.map(k => (
            <option key={k} value={k}>
              {monthLabel(k)}
            </option>
          ))}
        </select>
      </div>

      {/* 1. Plans paid this month */}
      <div className="card-bg rounded-lg p-4">
        <div className="flex justify-between items-center border-b border-theme pb-2 mb-3">
          <h3 className="text-sm font-bold text-primary">📦 الاشتراكات المدفوعة في {monthLabel(monthKey)}</h3>
          <span className="text-[11px] text-muted font-bold">الإجمالي: {totalPackages} اشتراك</span>
        </div>
        {plans.length === 0 ? (
          <div className="text-center text-muted text-xs py-6 border border-dashed border-theme rounded-lg">
            مفيش اشتراكات باقات اتدفعت في الشهر ده.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
              {plans.map(g => (
                <button
                  key={g.plan}
                  onClick={() => setOpenPlan(openPlan === g.plan ? null : g.plan)}
                  className={`input-bg rounded-lg p-3 text-center border transition-all ${
                    openPlan === g.plan ? 'border-primary shadow-[0_0_10px_var(--primary-glow)]' : 'border-theme'
                  }`}
                >
                  <div className="text-[11px] text-muted font-bold">{g.plan}</div>
                  <div className="text-2xl font-black text-primary-light">{g.count}</div>
                  <div className="text-[10px] text-success font-bold">{g.revenue} ج</div>
                </button>
              ))}
            </div>
            <p className="text-[10px] text-muted mt-2">دوس على أي باقة تشوف مين اللي دافعها.</p>
            {openPlan &&
              (() => {
                const g = plans.find(x => x.plan === openPlan);
                if (!g) return null;
                return (
                  <div className="mt-3 border border-theme rounded-lg p-3 space-y-1.5">
                    <div className="text-xs font-bold text-primary mb-1">
                      {g.plan} — {g.count} اشتراك ({g.players.length} لاعب)
                    </div>
                    {g.players.filter(x => matches(x.player)).map(({ player, times, paid }) => (
                      <button
                        key={player.id}
                        onClick={() => onOpenHistory(player.id)}
                        className="w-full flex justify-between items-center input-bg rounded px-3 py-2 text-xs border border-theme/50 hover:border-primary transition-all"
                      >
                        <span className="font-bold text-main">
                          {player.number ? `#${player.number} | ` : ''}
                          {player.name}
                          <span className="text-muted font-normal"> — {player.sport || 'العام'}</span>
                        </span>
                        <span className="text-muted">
                          {times > 1 && <b className="text-amber-400 ml-2">جدد {times} مرات</b>}
                          <b className="text-success">{paid} ج</b>
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })()}
          </>
        )}
      </div>

      {/* 2. Commitment per player */}
      <div className="card-bg rounded-lg p-4">
        <div className="flex flex-wrap justify-between items-center border-b border-theme pb-2 mb-3 gap-2">
          <h3 className="text-sm font-bold text-primary">✅ التزام كل لاعب في {monthLabel(monthKey)}</h3>
          <span className="text-[11px] text-muted font-bold">
            متوسط الالتزام: <b className="text-primary-light">{avg}%</b>
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 mb-3 text-center">
          {(['good', 'mid', 'low'] as const).map(l => (
            <button
              key={l}
              onClick={() => setLevelFilter(levelFilter === l ? 'All' : l)}
              className={`input-bg rounded-lg p-2 border ${levelFilter === l ? 'border-primary' : 'border-theme'}`}
            >
              <div className={`text-xl font-black ${LEVEL_STYLE[l].text}`}>{counts[l]}</div>
              <div className="text-[10px] text-muted font-bold">
                {LEVEL_STYLE[l].label} {l === 'good' ? '(80%+)' : l === 'mid' ? '(50–79%)' : '(أقل من 50%)'}
              </div>
            </button>
          ))}
        </div>

        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="🔍 ابحث عن لاعب بالاسم أو الرقم..."
          className="w-full input-bg rounded-lg px-3 py-2.5 text-sm border border-theme mb-2"
        />
        <div className="flex gap-2 mb-3">
          <select
            value={planFilter}
            onChange={e => setPlanFilter(e.target.value)}
            className="w-1/2 input-bg rounded-lg px-2 py-2 text-xs border border-theme"
          >
            <option value="All">كل الباقات</option>
            {planNames.map(p => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            value={levelFilter}
            onChange={e => setLevelFilter(e.target.value as 'All' | Level)}
            className="w-1/2 input-bg rounded-lg px-2 py-2 text-xs border border-theme"
          >
            <option value="All">كل المستويات</option>
            <option value="good">ملتزم</option>
            <option value="mid">متوسط</option>
            <option value="low">ضعيف</option>
            <option value="none">بدون باقة</option>
          </select>
        </div>

        {visible.length === 0 ? (
          <div className="text-center text-muted text-xs py-6 border border-dashed border-theme rounded-lg">
            مفيش لاعيبة هنا.
          </div>
        ) : (
          <div className="space-y-1.5">
            {visible.map(r => {
              const l = levelOf(r);
              const s = LEVEL_STYLE[l];
              return (
                <button
                  key={r.player.id}
                  onClick={() => onOpenHistory(r.player.id)}
                  className="w-full input-bg rounded-lg px-3 py-2 border border-theme/50 hover:border-primary transition-all text-right"
                >
                  <div className="flex justify-between items-center text-xs gap-2">
                    <span className="font-bold text-main truncate">
                      {r.player.number ? `#${r.player.number} | ` : ''}
                      {r.player.name}
                      <span className="text-muted font-normal"> — {r.plan === NO_PLAN ? 'بدون اشتراك' : r.plan}</span>
                    </span>
                    <span className="whitespace-nowrap">
                      {r.percent !== null ? (
                        <>
                          <span className="text-muted">حضر {r.attended} من {r.expected} </span>
                          <b className={s.text}>{r.percent}%</b>
                        </>
                      ) : (
                        <span className="text-muted">حضر {r.attended} مرة</span>
                      )}
                    </span>
                  </div>
                  {r.percent !== null && (
                    <div className="w-full bg-black/30 rounded-full h-1.5 mt-1.5 overflow-hidden">
                      <div className={`h-1.5 rounded-full ${s.bar}`} style={{ width: `${Math.min(r.percent, 100)}%` }} />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
