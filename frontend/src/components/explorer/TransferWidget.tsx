import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { formatBytes } from '../../utils/format';

export const TransferWidget: React.FC = () => {
  const { t } = useI18n();
  const { transfers, transfersMinimized, setTransfersMinimized, removeTransfer } = useStore();

  if (transfers.length === 0) return null;

  const activeCount = transfers.filter((t) => t.status === 'running').length;

  const handleCancel = (id: string) => {
    const tr = transfers.find((t) => t.id === id);
    if (!tr) return;
    if (tr.cancelFn) {
      tr.cancelFn();
    } else if (tr.status === 'running') {
      void api.cancelTask(id, tr.nodeId).catch(() => undefined);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-2xl menu-shadow overflow-hidden">
      <div
        className="flex items-center justify-between px-4 py-2.5 bg-[var(--bg-sidebar)] border-b border-[var(--border-subtle)] cursor-pointer"
        onClick={() => setTransfersMinimized(!transfersMinimized)}
      >
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
          {activeCount > 0 ? (
            <Loader2 className="w-4 h-4 text-[#06B6D4] animate-spin" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
          )}
          <span>
            {activeCount > 0
              ? activeCount > 1
                ? t('{n} transferencias en curso', { n: activeCount })
                : t('{n} transferencia en curso', { n: activeCount })
              : t('Transferencias')}
          </span>
        </div>
        <button
          type="button"
          className="p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          aria-label={t('Minimizar')}
        >
          {transfersMinimized ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {!transfersMinimized && (
        <div className="max-h-64 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {transfers.map((tr) => (
            <div key={tr.id} className="px-4 py-2.5 text-[12.5px]">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="truncate font-medium text-[var(--text-primary)]">{tr.label}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {tr.status === 'running' && (
                    <button
                      type="button"
                      onClick={() => handleCancel(tr.id)}
                      title={t('Cancelar')}
                      className="text-[var(--text-secondary)] hover:text-red-500"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {tr.status !== 'running' && (
                    <button
                      type="button"
                      onClick={() => removeTransfer(tr.id)}
                      title={t('Cerrar')}
                      className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {tr.status === 'running' && (
                <>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden mb-1">
                    <div
                      className="h-full rounded-full bg-[#06B6D4] transition-all duration-150"
                      style={{ width: `${Math.min(100, tr.progress)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <span>{Math.round(tr.progress)}%</span>
                    <span>
                      {tr.speedBps && tr.speedBps > 0 ? `${formatBytes(tr.speedBps)}/s` : formatBytes(tr.processedBytes)}
                    </span>
                  </div>
                </>
              )}

              {tr.status === 'completed' && (
                <div className="flex items-center gap-1 text-[11px] text-[#10B981]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t('Completado')}</span>
                </div>
              )}

              {tr.status === 'cancelled' && (
                <span className="text-[11px] text-[var(--text-secondary)]">{t('Cancelado')}</span>
              )}

              {tr.status === 'error' && (
                <div className="flex items-center gap-1 text-[11px] text-[#EF4444]">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tr.error || t('Error')}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
