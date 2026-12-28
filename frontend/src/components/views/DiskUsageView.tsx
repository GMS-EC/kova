import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronRight,
  Copy as CopyIcon,
  ExternalLink,
  File as FileIcon,
  Folder,
  Loader2,
  Menu,
  PieChart,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { DiskUsageEntry, DiskUsageResponse } from '../../types';
import { formatBytes } from '../../utils/format';
import { ConfirmModal } from '../modals/ConfirmModal';

interface DiskUsageViewProps {
  initialPath: string;
  onOpenInExplorer: (path: string) => void;
  onScanDuplicates: (path: string) => void;
}

const SEGMENT_COLORS = [
  'bg-[#0D7A91] dark:bg-[#24B8D4]',
  'bg-[#1D9BF0] dark:bg-[#38BDF8]',
  'bg-[#10B981] dark:bg-[#34D399]',
  'bg-[#F59E0B] dark:bg-[#FBBF24]',
  'bg-[#6366F1] dark:bg-[#818CF8]',
];

function formatElapsed(ms?: number): string {
  if (ms == null) return '0.0s';
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}m ${s}s`;
}

export const DiskUsageView: React.FC<DiskUsageViewProps> = ({
  initialPath,
  onOpenInExplorer,
  onScanDuplicates,
}) => {
  const { t } = useI18n();
  const { setActiveView, setMobileSidebarOpen, addToast } = useStore();
  const [targetPath, setTargetPath] = useState(initialPath);
  const [data, setData] = useState<DiskUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DiskUsageEntry | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const activeTaskIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const cancelActiveTask = async (silent = false) => {
    stopPolling();
    const taskId = activeTaskIdRef.current;
    activeTaskIdRef.current = null;
    if (!taskId) return;
    if (!silent) setCancelling(true);
    try {
      await api.cancelTask(taskId);
    } catch {
    } finally {
      if (mountedRef.current && !silent) {
        setCancelling(false);
        setLoading(false);
        setData((prev) => (prev ? { ...prev, scanning: false, cancelled: true } : prev));
      }
    }
  };

  const pollTask = async (taskId: string) => {
    if (!mountedRef.current || activeTaskIdRef.current !== taskId) return;
    try {
      const res = await api.getTask(taskId);
      if (!mountedRef.current || activeTaskIdRef.current !== taskId) return;
      const task = res.task;
      setProgress(task.progress ?? 0);
      if (task.result) {
        setData(task.result as unknown as DiskUsageResponse);
      }
      if (task.status === 'running') {
        pollTimerRef.current = window.setTimeout(() => void pollTask(taskId), 350);
      } else {
        activeTaskIdRef.current = null;
        setLoading(false);
        setCancelling(false);
        if (task.status === 'error') {
          addToast(task.error || t('Error al analizar el espacio'), 'error');
        }
      }
    } catch (err) {
      if (!mountedRef.current || activeTaskIdRef.current !== taskId) return;
      activeTaskIdRef.current = null;
      setLoading(false);
      setCancelling(false);
      addToast(err instanceof Error ? err.message : t('Se perdió el seguimiento del escaneo'), 'error');
    }
  };

  const loadUsage = async (path: string, refresh = false) => {
    await cancelActiveTask(true);
    setLoading(true);
    setCancelling(false);
    setProgress(0);
    setTargetPath(path);
    setData(null);

    try {
      const res = await api.startDiskUsageScan(path, refresh);
      if (!mountedRef.current) return;
      if (res.cached && res.result) {
        setData(res.result);
        setProgress(100);
        setLoading(false);
        return;
      }
      if (res.task_id) {
        activeTaskIdRef.current = res.task_id;
        void pollTask(res.task_id);
      } else {
        setLoading(false);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setLoading(false);
      addToast(err instanceof Error ? err.message : t('No se pudo analizar el espacio'), 'error');
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    void loadUsage(initialPath, false);
    return () => {
      mountedRef.current = false;
      void cancelActiveTask(true);
    };
  }, [initialPath]);

  const handleDelete = async (entry: DiskUsageEntry, permanent: boolean) => {
    try {
      await api.remove([entry.path], permanent);
      addToast(
        permanent ? t('Elemento eliminado definitivamente') : t('Elemento movido a la papelera'),
        'success'
      );
      await loadUsage(targetPath, true);
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo eliminar'), 'error');
    }
  };

  const parentCrumb =
    data && data.breadcrumbs.length > 1 ? data.breadcrumbs[data.breadcrumbs.length - 2] : null;
  const isScanning = loading || Boolean(data?.scanning);

  const topSegments = data && data.entries.length > 0 ? data.entries.slice(0, 5) : [];
  const otherPercent =
    data && data.entries.length > 5
      ? Math.max(
          0,
          100 - topSegments.reduce((acc, item) => acc + item.percent, 0)
        )
      : 0;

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
          <PieChart className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <h1 className="text-[15px] font-semibold text-[var(--text-primary)] truncate">
            {t('Analizador de espacio')}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onScanDuplicates(targetPath)}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <CopyIcon className="w-3.5 h-3.5" />
            {t('Buscar duplicados')}
          </button>
          <button
            type="button"
            onClick={() => void loadUsage(targetPath, true)}
            title={t('Recalcular')}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setActiveView('explorer')}
            title={t('Volver a Archivos')}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="px-4 md:px-6 py-3 border-b border-[var(--border-subtle)] space-y-2.5 bg-[var(--bg-sidebar)]/40">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {parentCrumb && (
            <button
              type="button"
              onClick={() => void loadUsage(parentCrumb.path)}
              title={t('Subir un nivel')}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0 mr-1"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
          )}
          {data?.breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.path}>
              {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0 opacity-60" />}
              <button
                type="button"
                onClick={() => void loadUsage(crumb.path)}
                className={`px-2 py-1 rounded-md text-[13px] whitespace-nowrap transition-colors ${
                  idx === data.breadcrumbs.length - 1
                    ? 'font-semibold text-[var(--text-primary)] bg-[var(--bg-hover)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {crumb.name}
              </button>
            </React.Fragment>
          ))}
          {!data && (
            <span className="font-mono text-[12px] text-[var(--text-secondary)] truncate">{targetPath}</span>
          )}
        </div>

        {data && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12.5px] text-[var(--text-secondary)]">
            <span>
              {t('Total analizado:')}{' '}
              <strong className="font-mono text-[var(--text-primary)] tabular-nums">
                {formatBytes(data.total_size)}
              </strong>
            </span>
            {data.disk_total > 0 && (
              <span>
                {t('Disco:')}{' '}
                <strong className="font-mono text-[var(--text-primary)] tabular-nums">
                  {formatBytes(data.disk_used)}
                </strong>{' '}
                / <span className="font-mono tabular-nums">{formatBytes(data.disk_total)}</span>{' '}
                (<span className="font-mono tabular-nums">{formatBytes(data.disk_free)}</span> {t('libre')})
              </span>
            )}
            {data.elapsed_ms != null && !isScanning && (
              <span className="font-mono text-[11.5px] opacity-80 tabular-nums">
                {formatElapsed(data.elapsed_ms)}
              </span>
            )}
            {data.excluded_count > 0 && (
              <span className="text-[11.5px] opacity-75">
                {t('{n} montaje(s) virtual(es) excluido(s)', { n: data.excluded_count })}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4">
        <div className="max-w-4xl space-y-4">
          {isScanning && (
            <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--accent)]/40 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Loader2 className="w-4 h-4 text-[var(--accent)] animate-spin shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {t('Escaneando carpeta en vivo')}
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)] font-mono truncate">
                      {data?.current_entry
                        ? t('Leyendo: {name}', { name: data.current_entry })
                        : t('Preparando lista de elementos...')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => void cancelActiveTask(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                  {cancelling ? t('Deteniendo...') : t('Cancelar')}
                </button>
              </div>

              <div className="h-2 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                  style={{
                    width: `${
                      data && (data.total_entries ?? 0) > 0
                        ? Math.max(4, Math.min(100, progress))
                        : 18
                    }%`,
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-[var(--text-secondary)] font-mono tabular-nums">
                <span>
                  {t('{scanned} / {total} elementos', {
                    scanned: data?.scanned_entries ?? 0,
                    total: data?.total_entries ?? '—',
                  })}
                </span>
                <span>{t('{n} archivos', { n: data?.scanned_files ?? 0 })}</span>
                <span>{formatBytes(data?.total_size ?? 0)}</span>
                <span>{formatElapsed(data?.elapsed_ms)}</span>
              </div>
            </div>
          )}

          {!isScanning && data?.cancelled && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[12.5px] text-amber-800 dark:text-amber-200">
              <span>{t('Escaneo detenido. Se muestran los resultados parciales recopilados.')}</span>
              <button
                type="button"
                onClick={() => void loadUsage(targetPath, true)}
                className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-medium shrink-0"
              >
                {t('Recalcular')}
              </button>
            </div>
          )}

          {data && data.entries.length > 0 && data.total_size > 0 && (
            <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
              <div className="h-3 rounded-md overflow-hidden flex gap-px bg-[var(--bg-hover)]">
                {topSegments.map((item, idx) => (
                  <button
                    key={item.path}
                    type="button"
                    title={`${item.name}: ${formatBytes(item.size)} (${item.percent.toFixed(1)}%)`}
                    onClick={() => {
                      if (item.is_dir) void loadUsage(item.path);
                    }}
                    className={`h-full transition-all ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]} ${
                      item.is_dir ? 'cursor-pointer hover:opacity-85' : 'cursor-default'
                    }`}
                    style={{ width: `${Math.max(item.percent > 0 ? 1 : 0, item.percent)}%` }}
                  />
                ))}
                {otherPercent > 0.5 && (
                  <div
                    className="h-full bg-slate-300 dark:bg-slate-600"
                    style={{ width: `${otherPercent}%` }}
                    title={t('Otros: {pct}%', { pct: otherPercent.toFixed(1) })}
                  />
                )}
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {topSegments.map((item, idx) => (
                  <button
                    key={`legend-${item.path}`}
                    type="button"
                    onClick={() => {
                      if (item.is_dir) void loadUsage(item.path);
                    }}
                    className={`inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] ${
                      item.is_dir ? 'hover:text-[var(--text-primary)] cursor-pointer' : 'cursor-default'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-[3px] shrink-0 ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}`} />
                    <span className="truncate max-w-[160px]">{item.name}</span>
                    <span className="font-mono text-[11px] tabular-nums opacity-80">
                      {item.percent.toFixed(0)}%
                    </span>
                  </button>
                ))}
                {otherPercent > 0.5 && (
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                    <span className="w-2.5 h-2.5 rounded-[3px] bg-slate-300 dark:bg-slate-600 shrink-0" />
                    <span>{t('Otros')}</span>
                    <span className="font-mono text-[11px] tabular-nums opacity-80">
                      {otherPercent.toFixed(0)}%
                    </span>
                  </span>
                )}
              </div>
            </div>
          )}

          {!isScanning && (!data || data.entries.length === 0) ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
              <PieChart className="w-9 h-9 opacity-30" />
              <p className="text-[13.5px]">{t('Carpeta vacía o sin elementos analizables.')}</p>
            </div>
          ) : (
            data &&
            data.entries.length > 0 && (
              <div className="space-y-1.5">
                {data.entries.map((entry) => (
                  <div
                    key={entry.path}
                    className="group p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent)]/50 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.is_dir) void loadUsage(entry.path);
                        }}
                        className={`flex items-center gap-2.5 min-w-0 flex-1 text-left ${
                          entry.is_dir ? 'cursor-pointer hover:text-[var(--accent)]' : 'cursor-default'
                        }`}
                      >
                        {entry.is_dir ? (
                          <Folder className="w-4 h-4 text-[var(--accent)] shrink-0" />
                        ) : (
                          <FileIcon className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                        )}
                        <span className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                          {entry.name}
                        </span>
                        {entry.is_dir && (
                          <span className="text-[11.5px] text-[var(--text-secondary)] shrink-0 hidden sm:inline font-mono tabular-nums">
                            {t('{n} arch.', { n: entry.file_count })}
                          </span>
                        )}
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        {entry.allocated_size != null &&
                          entry.size > 0 &&
                          Math.abs(entry.allocated_size - entry.size) > 4096 &&
                          (entry.allocated_size / entry.size < 0.9 || entry.allocated_size / entry.size > 1.1) && (
                            <span
                              title={t('Tamaño real ocupado en bloques del sistema de archivos (útil para archivos sparse)')}
                              className="hidden md:inline font-mono text-[10.5px] text-[var(--text-secondary)] tabular-nums"
                            >
                              {t('En disco: {size}', { size: formatBytes(entry.allocated_size) })}
                            </span>
                          )}
                        <span className="font-mono text-[12.5px] font-medium text-[var(--text-primary)] tabular-nums">
                          {formatBytes(entry.size)}
                        </span>
                        <span className="font-mono text-[11.5px] text-[var(--text-secondary)] w-12 text-right tabular-nums">
                          {entry.percent.toFixed(1)}%
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenInExplorer(entry.is_dir ? entry.path : data.path)}
                          title={t('Abrir en explorador')}
                          className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(entry)}
                          title={t('Mover a papelera')}
                          className="p-1.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                        style={{
                          width: `${Math.max(entry.percent > 0 ? 1 : 0, Math.min(100, entry.percent))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </div>
      </div>

      {deleteTarget && (
        <ConfirmModal
          title={t('Eliminar elemento')}
          message={t('¿Deseas eliminar "{name}" ({size})?', {
            name: deleteTarget.name,
            size: formatBytes(deleteTarget.size),
          })}
          permanentToggle
          onClose={() => setDeleteTarget(null)}
          onConfirm={(permanent) => void handleDelete(deleteTarget, permanent)}
        />
      )}
    </div>
  );
};
