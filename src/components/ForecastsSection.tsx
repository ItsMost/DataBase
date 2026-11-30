/**
 * "التوقعات" tab: expected net profit at the end of this month, how it is built,
 * today's numbers and the renewals still due this month. Read only.
 */
import React, { useMemo } from 'react';
import type { Player, ExpectedAttendee } from '../types';
import { getSettings, suggestGymCost, SINGLE_SESSION } from '../lib/subscription';
import { computeMonthForecast, OVERDUE_WINDOW_DAYS, type RenewalItem } from '../lib/forecast';
import { MONTH_NAMES } from '../lib/constants';
import { formatDate } from '../lib/dates';

interface ForecastsSectionProps {
  players: Player[];
  expectedAttendees: ExpectedAttendee[];
  getTodayDate: () => string;
  onOpenHistory?: (id: string) => void;
}

const money = (n: number) => `${Math.round(n).toLocaleString('en-US')} ج`;
const monthName = (key: string) => MONTH_NAMES[Number(key.slice(5, 7)) - 1] || key;

export const ForecastsSection: React.FC<ForecastsSectionProps> = ({
  players,
  expectedAttendees,
  getTodayDate,
  onOpenHistory,
}) => {
  const today = getTodayDate();
  const settings = getSettings(players);
  const f = useMemo(() => computeMonthForecast(players, settings, today), [players, settings, today]);

  // --- Today ---
  let todayRevenue = 0;
  let todayCost = 0;
  players.forEach(p => {
    if (p.isSystem) return;
    p.history?.forEach(h => {
      if (h.date === today) {
        todayRevenue += h.paid || 0;
        todayCost += h.cost || 0;
      }
    });
  });
  const attendedToday = players.filter(p => !p.isSystem && !p.isDeleted && p.attendance?.includes(today)).length;
  const expectedList = expectedAttendees.filter(a => !a.isDeleted);
  const expectedTodayNet = expectedList.reduce(
    (s, a) =>
      s + (a.paid || 0) - (typeof a.cost === 'number' ? a.cost : suggestGymCost(settings, a.subType || SINGLE_SESSION, a.paid || 0)),
    0
  );

  // --- Month ---
  const monthPct = Math.round((f.dayOfMonth / f.daysInMonth) * 100);
  const vsLast = f.lastMonth.profit > 0 ? Math.round(((f.expectedProfit - f.lastMonth.profit) / f.lastMonth.profit) * 100) : null;
  const parts = [
    { key: 'actual', label: 'اتحصّل لحد النهارده', value: f.actual.profit, color: 'bg-emerald-500', text: 'text-success' },
    { key: 'renew', label: 'تجديدات متوقعة', value: f.renewalsExpected, color: 'bg-sky-500', text: 'text-sky-400' },
    { key: 'daily', label: 'حصص فردي وزيادة', value: f.dailyExpected, color: 'bg-violet-500', text: 'text-violet-400' },
  ];
  const barTotal = parts.reduce((s, p) => s + Math.max(0, p.value), 0) || 1;
  const overdue = f.renewals.filter(r => r.overdue);
  const upcoming = f.renewals.filter(r => !r.overdue);

  return (
    <div className="space-y-5 pb-8">
      {/* 1. Hero: end of month */}
      <div className="card-bg rounded-2xl p-5 sm:p-6 border border-theme relative overflow-hidden">
        <div className="flex flex-wrap justify-between items-start gap-3">
          <div>
            <div className="text-xs text-muted font-bold">صافي الربح المتوقع آخر شهر {monthName(f.monthKey)}</div>
            <div className="text-4xl sm:text-5xl font-black text-primary-light glow-text mt-1 tracking-tight">
              {money(f.expectedProfit)}
            </div>
            <div className="text-[11px] text-muted mt-2">
              أقل حاجة <b className="text-main">{money(f.minProfit)}</b> (لو مفيش فلوس تانية دخلت) — أقصى حاجة{' '}
              <b className="text-main">{money(f.maxProfit)}</b> (لو كل اللي عليه تجديد جدد)
            </div>
          </div>
          <div className="input-bg border border-theme rounded-xl px-4 py-3 text-center min-w-[130px]">
            <div className="text-[10px] text-muted font-bold">الشهر اللي فات ({monthName(f.lastMonth.key)})</div>
            <div className="text-lg font-black text-main">{money(f.lastMonth.profit)}</div>
            {vsLast !== null && (
              <div className={`text-[11px] font-black ${vsLast >= 0 ? 'text-success' : 'text-danger'}`}>
                {vsLast >= 0 ? '▲' : '▼'} {Math.abs(vsLast)}%
              </div>
            )}
          </div>
        </div>

        {/* stacked bar */}
        <div className="mt-5">
          <div className="flex h-3 rounded-full overflow-hidden bg-black/30">
            {parts.map(p => (
              <div key={p.key} className={p.color} style={{ width: `${(Math.max(0, p.value) / barTotal) * 100}%` }} />
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3">
            <div className="input-bg rounded-xl p-3 border border-theme">
              <div className="flex items-center gap-1.5 text-[11px] text-muted font-bold">
                <span className="w-2 h-2 rounded-full bg-emerald-500" /> {parts[0].label}
              </div>
              <div className={`text-xl font-black ${parts[0].text}`}>{money(f.actual.profit)}</div>
              <div className="text-[10px] text-muted mt-1 leading-relaxed">
                إيرادات {money(f.actual.revenue)} − جيم {money(f.actual.cost)} − مصروفات {money(f.actual.expenses)}
              </div>
            </div>
            <div className="input-bg rounded-xl p-3 border border-theme">
              <div className="flex items-center gap-1.5 text-[11px] text-muted font-bold">
                <span className="w-2 h-2 rounded-full bg-sky-500" /> {parts[1].label}
              </div>
              <div className={`text-xl font-black ${parts[1].text}`}>+{money(f.renewalsExpected)}</div>
              <div className="text-[10px] text-muted mt-1 leading-relaxed">
                {f.renewals.length} لاعب عليهم تجديد ({money(f.renewalsNet)} صافي) × نسبة التجديد عندك{' '}
                <b className="text-main">{Math.round(f.renewalRate * 100)}%</b>
              </div>
            </div>
            <div className="input-bg rounded-xl p-3 border border-theme">
              <div className="flex items-center gap-1.5 text-[11px] text-muted font-bold">
                <span className="w-2 h-2 rounded-full bg-violet-500" /> {parts[2].label}
              </div>
              <div className={`text-xl font-black ${parts[2].text}`}>
                {f.dailyExpected >= 0 ? '+' : ''}
                {money(f.dailyExpected)}
              </div>
              <div className="text-[10px] text-muted mt-1 leading-relaxed">
                متوسط {money(f.dailyNet)} في اليوم (آخر 30 يوم) × {f.sessionDaysLeft} يوم باقيين{f.sessionDaysLeft > f.remainingDays ? ' (بالنهارده)' : ''}
              </div>
            </div>
          </div>
        </div>

        {/* month progress */}
        <div className="mt-4">
          <div className="flex justify-between text-[10px] text-muted font-bold mb-1">
            <span>يوم {f.dayOfMonth} من {f.daysInMonth}</span>
            <span>{f.remainingDays === 0 ? 'آخر يوم في الشهر' : `فاضل ${f.remainingDays} يوم`}</span>
          </div>
          <div className="h-1.5 rounded-full bg-black/30 overflow-hidden">
            <div className="h-1.5 rounded-full" style={{ width: `${monthPct}%`, backgroundColor: 'var(--primary)' }} />
          </div>
        </div>
      </div>

      {/* 2. Today */}
      <div className="grid grid-cols-3 gap-2">
        <div className="card-bg rounded-xl p-3 text-center border border-theme">
          <div className="text-[10px] text-muted font-bold">حضروا النهارده</div>
          <div className="text-2xl font-black text-main">{attendedToday}</div>
        </div>
        <div className="card-bg rounded-xl p-3 text-center border border-theme">
          <div className="text-[10px] text-muted font-bold">صافي النهارده</div>
          <div className="text-2xl font-black text-success">{money(todayRevenue - todayCost)}</div>
        </div>
        <div className="card-bg rounded-xl p-3 text-center border border-theme">
          <div className="text-[10px] text-muted font-bold">متوقع ييجوا ({expectedList.length})</div>
          <div className="text-2xl font-black text-primary-light">+{money(expectedTodayNet)}</div>
        </div>
      </div>

      {/* 3. Renewals due this month */}
      <div className="card-bg rounded-2xl p-4 border border-theme">
        <div className="flex justify-between items-center border-b border-theme pb-2 mb-3">
          <h3 className="text-sm font-bold text-primary">🔁 تجديدات الشهر ده</h3>
          <span className="text-[11px] text-muted font-bold">لو كلهم جددوا: +{money(f.renewalsNet)}</span>
        </div>
        <RenewalGroup
          title={`متأخرين (خلص من أقل من ${OVERDUE_WINDOW_DAYS} يوم ولسه مجددوش)`}
          tone="danger"
          items={overdue}
          empty="مفيش حد متأخر."
          onOpenHistory={onOpenHistory}
        />
        <div className="h-3" />
        <RenewalGroup
          title="هيخلصوا قبل آخر الشهر"
          tone="warn"
          items={upcoming}
          empty="مفيش اشتراكات هتخلص قبل آخر الشهر."
          onOpenHistory={onOpenHistory}
        />
      </div>

      <details className="card-bg rounded-xl p-4 border border-theme text-[11px] text-muted leading-relaxed">
        <summary className="cursor-pointer font-bold text-main text-xs">إزاي الرقم ده بيتحسب؟</summary>
        <ul className="list-disc pr-5 mt-2 space-y-1">
          <li>بنبدأ من صافي ربح الشهر لحد النهارده، وده نفس الرقم اللي في الكارت اللي فوق.</li>
          <li>
            بنضيف اللاعيبة اللي اشتراكهم هيخلص قبل آخر الشهر أو خلص من قريب، مضروبين في نسبة التجديد الحقيقية عندك
            (اتحسبت من {f.renewalRateSamples} اشتراك خلصوا في آخر 6 شهور). المتأخرين بيتحسبوا على قد الأيام اللي فاضلة في الشهر بس.
          </li>
          <li>الباقات اللي بتخلص بعدد الحصص: بنتوقع آخر حصة من سرعة حضور اللاعب نفسه (الحصص الباقية ÷ معدل حضوره).</li>
          <li>بنضيف صافي الحصص الفردي والزيادة: متوسط آخر 30 يوم (الأيام الفاضية محسوبة صفر) × الأيام اللي فاضلة.</li>
          <li>المصروفات اللي لسه متسجلتش مش داخلة في التوقع.</li>
        </ul>
      </details>
    </div>
  );
};

const RenewalGroup: React.FC<{
  title: string;
  tone: 'danger' | 'warn';
  items: RenewalItem[];
  empty: string;
  onOpenHistory?: (id: string) => void;
}> = ({ title, tone, items, empty, onOpenHistory }) => {
  const color = tone === 'danger' ? 'text-danger' : 'text-amber-400';
  const total = items.reduce((s, r) => s + r.paid, 0);
  return (
    <div>
      <div className="flex justify-between items-center mb-1.5">
        <span className={`text-xs font-bold ${color}`}>
          {title} — {items.length}
        </span>
        {items.length > 0 && <span className="text-[10px] text-muted font-bold">{money(total)}</span>}
      </div>
      {items.length === 0 ? (
        <div className="text-[11px] text-muted text-center py-3 border border-dashed border-theme rounded-lg">{empty}</div>
      ) : (
        <div className="space-y-1.5">
          {items.map(r => (
            <button
              key={r.player.id}
              onClick={() => onOpenHistory?.(r.player.id)}
              className="w-full input-bg rounded-lg px-3 py-2 flex justify-between items-center border border-theme/50 hover:border-primary transition-all text-xs text-right"
            >
              <span className="truncate">
                <b className="text-main">
                  {r.player.number ? `#${r.player.number} | ` : ''}
                  {r.player.name}
                </b>
                <span className="text-muted"> — {r.plan}</span>
              </span>
              <span className="whitespace-nowrap text-left">
                <b className={color}>{money(r.paid)}</b>
                <span className="text-muted text-[10px] block">
                  {r.overdue
                    ? `خلص من ${r.days} يوم`
                    : `${r.estimated ? 'متوقع يخلص' : 'بيخلص'} ${r.days === 0 ? 'النهارده' : formatDate(r.endDate)}`}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
