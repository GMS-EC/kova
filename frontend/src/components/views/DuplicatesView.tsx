import React, { useEffect, useState } from 'react';
import { Check, Copy, Menu, Play, Square, Trash2, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { DuplicatesResult } from '../../types';
import { formatBytes, formatDateSpanish } from '../../utils/format';
import { ConfirmModal } from '../modals/ConfirmModal';

interface DuplicatesViewProps {
  initialPath: string;
}

const MIN_SIZE_OPTIONS = [
  { label: '1 KB', value: 1024 },
  { label: '100 KB', value: 100 * 1024 },
  { label: '1 MB', value: 1024 * 1024 },
  { label: '10 MB', value: 10 * 1024 * 1024 },
];

export const DuplicatesView: React.FC<DuplicatesViewProps> = ({ initialPath }) => {
  const { t } = useI18n();
  const { setActiveView, setMobileSidebarOpen, addToast, refreshDir } = useStore();
  const [minSize, setMinSize] = useState(1024);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<DuplicatesResult | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!taskId || !scanning) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getTask(taskId);
        const task = res.task;
        setProgress(task.progress);
        if (task.status === 'completed') {
          setScanning(false);
          setResult(task.result as unknown as DuplicatesResult);
          setSelectedPaths([]);
        } else if (task.status === 'error') {
          setScanning(false);
          addToast(task.error || t('Error al buscar duplicados'), 'error');
        } else if (task.status === 'cancelled') {
          setScanning(false);
          addToast(t('Escaneo cancelado'), 'info');
        }
      } catch {
        setScanning(false);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [taskId, scanning]);

  const startScan = async () => {
    setResult(null);
    setSelectedPaths([]);
    setProgress(0);
    setScanning(true);
    try {
      const res = await api.findDuplicates(initialPath, minSize);
      setTaskId(res.task_id);
    } catch (err) {
      setScanning(false);
      addToast(err instanceof Error ? err.message : t('No se pudo iniciar el escaneo'), 'error');
    }
  };

  const cancelScan = async () => {
    if (!taskId) return;
    try {
      await api.cancelTask(taskId);
    } catch {
    }
  };

  const togglePath = (p: string) => {
    setSelectedPaths((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const selectAllDuplicatesKeepOldest = () => {
    if (!result) return;
    const toSelect: string[] = [];
    for (const group of result.groups) {
      for (let i = 1; i < group.files.length; i += 1) {
        toSelect.push(group.files[i].path);
      }
    }
    setSelectedPaths(toSelect);
  };

  const handleDeleteSelected = async (permanent: boolean) => {
    if (!selectedPaths.length) return;
    try {
      await api.remove(selectedPaths, permanent);
      addToast(
        permanent
          ? t('{n} duplicado(s) eliminado(s) definitivamente', { n: selectedPaths.length })
          : t('{n} duplicado(s) movido(s) a la papelera', { n: selectedPaths.length }),
        'success'
      );
      void refreshDir();
      await startScan();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudieron eliminar los duplicados'), 'error');
    }
  };

  return (
    <div className="flex flex-col h-full bg-[var(--bg-canvas)]">
      <header className="h-14 px-4 md:px-6 flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="md:hidden p-1.5 rounded-lg text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            aria-label={t('Abrir menú')}
          >
            <Menu className="w-5 h-5" />
          </button>
          <Copy className="w-5 h-5 text-[var(--accent)] shrink-0" />
          <h1 className="text-[16px] font-bold text-[var(--text-primary)] truncate">
            {t('Detector de duplicados')}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setActiveView('explorer')}
          title={t('Volver a Archivos')}
          className="p-1.5 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      <div className="px-4 md:px-6 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-[13px] min-w-0">
          <span className="text-[var(--text-secondary)] shrink-0">{t('Carpeta:')}</span>
          <span className="font-mono text-[12px] text-[var(--text-primary)] truncate max-w-md">{initialPath}</span>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={minSize}
            disabled={scanning}
            onChange={(e) => setMinSize(Number(e.target.value))}
            className="px-3 py-1.5 rounded-full border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12.5px] text-[var(--text-primary)] outline-none"
          >
            {MIN_SIZE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t('Mínimo {label}', { label: opt.label })}
              </option>
            ))}
          </select>

          {scanning ? (
            <button
              type="button"
              onClick={() => void cancelScan()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-[13px] font-medium"
            >
              <Square className="w-3.5 h-3.5" />
              {t('Cancelar')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void startScan()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13px] font-medium"
            >
              <Play className="w-3.5 h-3.5" />
              {t('Escanear')}
            </button>
          )}
        </div>
      </div>

      {scanning && (
        <div className="px-4 md:px-6 py-4 border-b border-[var(--border-subtle)] space-y-2">
          <div className="flex justify-between text-[12.5px] text-[var(--text-secondary)]">
            <span>{t('Analizando archivos (tamaño → hash parcial → SHA-256)...')}</span>
            <span className="tabular-nums">{Math.round(progress)}%</span>
          </div>
          <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
              style={{ width: `${Math.max(5, progress)}%` }}
            />
          </div>
        </div>
      )}

      {result && !scanning && (
        <div className="px-4 md:px-6 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <div className="text-[var(--text-secondary)]">
            <strong className="text-[var(--text-primary)]">{t('{n} grupo(s)', { n: result.total_groups })}</strong> ·{' '}
            <strong className="text-[var(--text-primary)]">{t('{n} copia(s)', { n: result.total_duplicate_files })}</strong> ·{' '}
            {t('Espacio recuperable:')}{' '}
            <strong className="text-[var(--accent)]">{formatBytes(result.total_wasted_bytes)}</strong>
          </div>
          {result.total_groups > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAllDuplicatesKeepOldest}
                className="px-3 py-1 rounded-lg bg-[var(--bg-active)] text-[var(--text-active)] font-medium hover:opacity-90"
              >
                {t('Seleccionar duplicados (conservar más antiguo)')}
              </button>
              {selectedPaths.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t('Eliminar ({n})', { n: selectedPaths.length })}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4">
        {!result && !scanning && (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-[var(--text-secondary)]">
            <Copy className="w-10 h-10 opacity-30" />
            <p className="text-[14.5px] font-medium text-[var(--text-primary)]">
              {t('Listo para buscar archivos duplicados')}
            </p>
            <p className="text-[13px] max-w-md">
              {t('Agrupa archivos por tamaño exacto, verifica un hash parcial rápido y confirma con SHA-256 completo.')}
            </p>
          </div>
        )}

        {result && !scanning && result.groups.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-[var(--text-secondary)]">
            <Check className="w-10 h-10 text-emerald-500" />
            <p className="text-[14.5px] font-medium text-[var(--text-primary)]">
              {t('No se encontraron archivos duplicados')}
            </p>
          </div>
        )}

        {result && !scanning && result.groups.length > 0 && (
          <div className="space-y-4 max-w-4xl">
            {result.groups.map((group) => (
              <div
                key={group.hash}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-[var(--bg-sidebar)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="font-mono text-[var(--text-secondary)] truncate">
                    SHA-256: {group.hash.slice(0, 16)}…
                  </span>
                  <span className="text-[var(--text-primary)] font-medium">
                    {t('{size} c/u · {n} copias ({wasted} extra)', {
                      size: formatBytes(group.size),
                      n: group.files.length,
                      wasted: formatBytes(group.wasted_bytes),
                    })}
                  </span>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]/60">
                  {group.files.map((f, idx) => {
                    const checked = selectedPaths.includes(f.path);
                    return (
                      <label
                        key={f.path}
                        className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                          checked ? 'bg-[var(--bg-active)]/70' : 'hover:bg-[var(--bg-hover)]/50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePath(f.path)}
                          className="w-4 h-4 accent-[var(--primary)]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[13.5px] font-medium text-[var(--text-primary)] truncate">
                              {f.name}
                            </span>
                            {idx === 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-semibold">
                                {t('Más antiguo')}
                              </span>
                            )}
                          </div>
                          <p className="text-[11.5px] font-mono text-[var(--text-secondary)] truncate">
                            {f.path}
                          </p>
                        </div>
                        <span className="text-[11.5px] text-[var(--text-secondary)] shrink-0 hidden sm:inline">
                          {formatDateSpanish(f.mtime)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmDelete && (
        <ConfirmModal
          title={t('Eliminar duplicados')}
          message={t('¿Deseas eliminar los {n} archivo(s) seleccionados?', { n: selectedPaths.length })}
          permanentToggle
          onClose={() => setConfirmDelete(false)}
          onConfirm={(permanent) => void handleDeleteSelected(permanent)}
        />
      )}
    </div>
  );
};
