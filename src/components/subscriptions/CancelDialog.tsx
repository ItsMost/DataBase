/**
 * "إلغاء" asks what happened:
 *  - registered by mistake -> delete the payment (money and gym share leave every report)
 *  - the player stopped    -> stop the subscription, the money stays counted
 */
import React from 'react';
import { SINGLE_SESSION } from '../../lib/subscription';
import type { ActiveSectionVM } from '../../hooks/useActiveSection';

export const CancelDialog: React.FC<{ vm: ActiveSectionVM }> = ({ vm }) => {
  const { cancelDialogPlayerId, setCancelDialogPlayerId, players, onDeleteCurrentSubscription, onCancelSubscription, analysisOf } = vm;
  const player = players.find(p => p.id === cancelDialogPlayerId);
  if (!player) return null;
  const isSingle = player.subType === SINGLE_SESSION;
  const current = analysisOf(player).currentSub;
  const paid = isSingle ? player.paid || 0 : current?.paid ?? player.paid ?? 0;
  const cost = isSingle ? player.cost || 0 : current?.cost ?? player.cost ?? 0;
  const close = () => setCancelDialogPlayerId(null);

  return (
    <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4 backdrop-blur-sm" dir="rtl" onClick={close}>
      <div className="card-bg rounded-xl p-5 w-full max-w-sm border border-theme text-right space-y-3" onClick={e => e.stopPropagation()}>
        <h3 className="text-base font-bold text-main">
          إلغاء {isSingle ? 'حصة' : 'اشتراك'} {player.name}
        </h3>
        <p className="text-xs text-muted">
          {current?.subType || player.subType} — دفع {paid} ج · جيم {cost} ج
        </p>

        <button
          onClick={async () => {
            close();
            await onDeleteCurrentSubscription(player.id);
          }}
          className="w-full text-right rounded-lg px-3 py-3 border border-danger/50 bg-danger/10 hover:bg-danger/20 transition-all"
        >
          <div className="text-sm font-bold text-danger">🗑️ اتسجل بالغلط — امسحه وامسح فلوسه</div>
          <div className="text-[11px] text-muted mt-1">
            الـ {paid} ج هتتشال من الإيرادات والأرباح، والـ {cost} ج من نصيب الجيم{isSingle ? '، وحضور اليوم ده' : ''}.
          </div>
        </button>

        {!isSingle && (
          <button
            onClick={async () => {
              close();
              await onCancelSubscription(player.id);
            }}
            className="w-full text-right rounded-lg px-3 py-3 border border-theme input-bg hover:border-amber-500/50 transition-all"
          >
            <div className="text-sm font-bold text-amber-400">⏸️ وقّف الاشتراك بس</div>
            <div className="text-[11px] text-muted mt-1">اللاعب دفع فعلاً، الفلوس تفضل محسوبة.</div>
          </button>
        )}

        <button onClick={close} className="w-full input-bg rounded-lg px-3 py-2 border border-theme text-sm font-bold">
          رجوع
        </button>
      </div>
    </div>
  );
};
