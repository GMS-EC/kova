import React, { useEffect, useState } from 'react';
import { Box, Play, RefreshCw, RotateCw, ScrollText, Square, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { DockerContainer } from '../../types';

export const DockerView: React.FC = () => {
  const { t } = useI18n();
  const { activeNodeId, addToast } = useStore();
  const [containers, setContainers] = useState<DockerContainer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logsModal, setLogsModal] = useState<{ name: string; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadContainers = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.dockerContainers();
      setContainers(res.containers);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('No se pudieron cargar los contenedores'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadContainers();
  }, [activeNodeId]);

  const handleAction = async (c: DockerContainer, action: 'start' | 'stop' | 'restart') => {
    setBusyId(c.id);
    try {
      await api.dockerAction(c.id, action);
      addToast(`${c.name}: ${action} OK`, 'success');
      await loadContainers();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const openLogs = async (c: DockerContainer) => {
    try {
      const res = await api.dockerLogs(c.id, 150);
      setLogsModal({ name: c.name, text: res.logs || t('(Sin logs)') });
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudieron leer los logs'), 'error');
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Box className="w-5 h-5 text-[var(--accent)]" />
          <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">
            {t('Contenedores Docker')}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => void loadContainers()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {t('Actualizar')}
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-[13px] text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {!error && containers.length === 0 && !loading && (
        <p className="text-[13px] text-[var(--text-secondary)]">{t('No hay contenedores Docker.')}</p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {containers.map((c) => {
          const running = c.state === 'running';
          return (
            <div
              key={c.id}
              className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-[var(--text-primary)] truncate">{c.name}</p>
                  <p className="text-[11.5px] font-mono text-[var(--text-secondary)] truncate">{c.image}</p>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                    running
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {c.state}
                </span>
              </div>
              <p className="text-[11.5px] text-[var(--text-secondary)]">{c.status}</p>
              {c.ports.length > 0 && (
                <p className="text-[11px] font-mono text-[var(--text-secondary)] truncate">
                  {c.ports.join(', ')}
                </p>
              )}
              <div className="flex items-center gap-1.5 pt-1">
                {!running && (
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void handleAction(c, 'start')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] disabled:opacity-50"
                  >
                    <Play className="w-3 h-3" /> {t('Iniciar')}
                  </button>
                )}
                {running && (
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => void handleAction(c, 'stop')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[12px] disabled:opacity-50"
                  >
                    <Square className="w-3 h-3" /> {t('Detener')}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId === c.id}
                  onClick={() => void handleAction(c, 'restart')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <RotateCw className="w-3 h-3" /> {t('Reiniciar')}
                </button>
                <button
                  type="button"
                  onClick={() => void openLogs(c)}
                  className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <ScrollText className="w-3 h-3" /> Logs
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {logsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="w-full max-w-4xl h-[75vh] bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
              <span className="font-semibold text-[13.5px] text-[var(--text-primary)]">
                Logs — {logsModal.name}
              </span>
              <button
                type="button"
                onClick={() => setLogsModal(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-4 font-mono text-[11.5px] leading-5 text-[var(--text-primary)] whitespace-pre-wrap break-all">
              {logsModal.text}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
