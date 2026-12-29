import React, { useEffect, useState } from 'react';
import { ArrowUp, Copy, FolderInput, RefreshCw, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { Breadcrumb, FileItem } from '../../types';
import { formatBytes } from '../../utils/format';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { FolderIcon } from '../icons/FolderIcon';

interface SplitPanePanelProps {
  initialPath: string;
  selectedPaths: string[];
  onClose: () => void;
  onTransferDone: () => void;
}

export const SplitPanePanel: React.FC<SplitPanePanelProps> = ({
  initialPath,
  selectedPaths,
  onClose,
  onTransferDone,
}) => {
  const { t } = useI18n();
  const { addToast, showHidden, sortField, sortOrder, nodes, activeNodeId, transferRefreshTick } = useStore();
  const [targetNodeId, setTargetNodeId] = useState<number | null>(activeNodeId);
  const [panePath, setPanePath] = useState(initialPath);
  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([]);
  const [items, setItems] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadPane = async (target: string | null, nodeId: number | null = targetNodeId) => {
    setLoading(true);
    try {
      const res = await api.listDirForNode(nodeId, target, showHidden, sortField, sortOrder);
      setPanePath(res.current_path);
      setBreadcrumbs(res.breadcrumbs);
      setItems(res.items);
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo abrir la carpeta en el panel'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPane(initialPath, activeNodeId);
  }, []);

  useEffect(() => {
    if (transferRefreshTick === 0) return;
    void loadPane(panePath, targetNodeId);
    onTransferDone();
  }, [transferRefreshTick]);

  const parentCrumb = breadcrumbs.length > 1 ? breadcrumbs[breadcrumbs.length - 2] : null;
  const isCrossServer = targetNodeId !== activeNodeId;

  const handleTransfer = async (mode: 'copy' | 'move') => {
    if (selectedPaths.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      if (isCrossServer) {
        await api.transferBetweenNodes({
          source_node_id: activeNodeId,
          source_paths: selectedPaths,
          dest_node_id: targetNodeId,
          dest_dir: panePath,
          mode,
        });
        addToast(
          mode === 'copy'
            ? t('Transferencia entre servidores iniciada')
            : t('Movimiento entre servidores iniciado'),
          'info'
        );
        return;
      }
      if (mode === 'copy') {
        await api.copy(selectedPaths, panePath, 'rename');
        addToast(t('Copiados {n} elemento(s) a {dest}', { n: selectedPaths.length, dest: panePath }), 'success');
      } else {
        await api.move(selectedPaths, panePath, 'rename');
        addToast(t('Movidos {n} elemento(s) a {dest}', { n: selectedPaths.length, dest: panePath }), 'success');
      }
      await loadPane(panePath, targetNodeId);
      onTransferDone();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo completar la operación'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="hidden lg:flex flex-col w-[44%] min-w-[340px] max-w-[600px] h-full border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/40 shrink-0">
      {nodes.length > 0 && (
        <div className="px-3 py-1.5 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[12px]">
          <span className="text-[var(--text-secondary)] shrink-0">{t('Destino:')}</span>
          <select
            value={targetNodeId === null ? '' : String(targetNodeId)}
            onChange={(e) => {
              const nextId = e.target.value === '' ? null : Number(e.target.value);
              setTargetNodeId(nextId);
              void loadPane(null, nextId);
            }}
            className="flex-1 min-w-0 px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none"
          >
            <option value="">{t('Servidor local')}</option>
            {nodes.map((n) => (
              <option key={n.id} value={String(n.id)}>
                {n.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="h-14 px-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            disabled={!parentCrumb}
            onClick={() => parentCrumb && void loadPane(parentCrumb.path)}
            title={t('Subir un nivel')}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[12px] text-[var(--text-primary)] truncate" title={panePath}>
            {panePath}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void loadPane(panePath)}
            title={t('Actualizar panel')}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t('Cerrar doble panel')}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {selectedPaths.length > 0 && (
        <div className="px-3 py-2 flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-active)]/60 text-[12px]">
          <span className="text-[var(--text-active)] font-medium truncate">
            {t('{n} sel.', { n: selectedPaths.length })}
          </span>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleTransfer('copy')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] font-medium disabled:opacity-50"
          >
            <Copy className="w-3 h-3" />
            {t('Copiar aquí')}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleTransfer('move')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white font-medium disabled:opacity-50"
          >
            <FolderInput className="w-3 h-3" />
            {t('Mover aquí')}
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
        {items.length === 0 ? (
          <div className="py-12 text-center text-[12.5px] text-[var(--text-secondary)]">
            {loading ? t('Cargando...') : t('Carpeta vacía')}
          </div>
        ) : (
          items.map((item) => (
            <button
              key={item.path}
              type="button"
              onDoubleClick={() => {
                if (item.is_dir) void loadPane(item.path);
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-left transition-colors"
            >
              {item.is_dir ? (
                <FolderIcon name={item.name} size={22} className="shrink-0" />
              ) : (
                <FileTypeIcon item={item} size={20} />
              )}
              <span className="truncate flex-1 text-[13px] text-[var(--text-primary)]">
                {item.name}
              </span>
              <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                {item.is_dir ? '' : formatBytes(item.size)}
              </span>
            </button>
          ))
        )}
      </div>
    </section>
  );
};
