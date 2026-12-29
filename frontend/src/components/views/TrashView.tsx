import React, { useEffect, useState } from 'react';
import { Check, File as FileIcon, Folder, Menu, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n, type Language } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { TrashItem } from '../../types';
import { formatBytes } from '../../utils/format';
import { ConfirmModal } from '../modals/ConfirmModal';

function formatIsoDate(iso: string, lang: Language): string {
  try {
    const dt = new Date(iso);
    return dt.toLocaleString(lang === 'en' ? 'en-US' : 'es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const TrashView: React.FC = () => {
  const { lang, t } = useI18n();
  const { setActiveView, setMobileSidebarOpen, addToast, refreshDir, activeNodeId } = useStore();
  const [items, setItems] = useState<TrashItem[]>([]);
  const [totalSize, setTotalSize] = useState(0);
  const [retentionDays, setRetentionDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [confirmDeleteOne, setConfirmDeleteOne] = useState<TrashItem | null>(null);

  const loadTrash = async () => {
    setLoading(true);
    try {
      const res = await api.listTrash();
      setItems(res.items);
      setTotalSize(res.total_size);
      setRetentionDays(res.retention_days);
      setSelectedIds((prev) => prev.filter((id) => res.items.some((i) => i.id === id)));
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo cargar la papelera'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTrash();
  }, [activeNodeId]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === items.length && items.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((i) => i.id));
    }
  };

  const handleRestore = async (ids: string[]) => {
    if (!ids.length) return;
    try {
      await api.restoreTrash(ids);
      addToast(t('{n} elemento(s) restaurado(s)', { n: ids.length }), 'success');
      await loadTrash();
      void refreshDir();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo restaurar'), 'error');
    }
  };

  const handleDeleteOne = async (item: TrashItem) => {
    try {
      await api.deleteTrashItem(item.id);
      addToast(t('Elemento eliminado definitivamente'), 'success');
      await loadTrash();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo eliminar'), 'error');
    }
  };

  const handleEmpty = async () => {
    try {
      await api.emptyTrash();
      addToast(t('Papelera vaciada'), 'success');
      await loadTrash();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo vaciar la papelera'), 'error');
    }
  };

  const allSelected = items.length > 0 && selectedIds.length === items.length;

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
          <Trash2 className="w-5 h-5 text-[var(--accent)] shrink-0" />
          <h1 className="text-[16px] font-bold text-[var(--text-primary)] truncate">{t('Papelera')}</h1>
          <span className="text-[12.5px] text-[var(--text-secondary)] hidden sm:inline">
            {t('· {n} elemento(s)', { n: items.length })} · {formatBytes(totalSize)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadTrash()}
            title={t('Actualizar')}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmEmpty(true)}
              className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white text-[13px] font-medium transition-all"
            >
              {t('Vaciar papelera')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveView('explorer')}
            title={t('Volver a Archivos')}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="px-4 md:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] text-[12.5px] text-[var(--text-secondary)]">
        <div className="flex items-center gap-2.5">
          {items.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAll}
              className={`w-4 h-4 rounded-[5px] border flex items-center justify-center transition-colors ${
                allSelected
                  ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                  : 'border-slate-300 dark:border-slate-600'
              }`}
              title={allSelected ? t('Deseleccionar todo') : t('Seleccionar todo')}
            >
              {allSelected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
            </button>
          )}
          {selectedIds.length > 0 ? (
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[var(--accent)]">{t('{n} seleccionado(s)', { n: selectedIds.length })}</span>
              <button
                type="button"
                onClick={() => void handleRestore(selectedIds)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-active)] text-[var(--text-active)] font-medium hover:opacity-90"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('Restaurar')}
              </button>
            </div>
          ) : (
            <span>{t('Los elementos eliminados se purgan automáticamente tras {n} días.', { n: retentionDays })}</span>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-3">
        {loading ? (
          <div className="h-full flex items-center justify-center text-[13.5px] text-[var(--text-secondary)]">
            {t('Cargando papelera...')}
          </div>
        ) : items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-[var(--text-secondary)]">
            <Trash2 className="w-10 h-10 opacity-30" />
            <p className="text-[14.5px] font-medium text-[var(--text-primary)]">{t('La papelera está vacía')}</p>
            <p className="text-[13px]">{t('Los archivos que elimines aparecerán aquí para poder restaurarlos.')}</p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-secondary)]">
              <tr>
                <th className="py-2 w-8" />
                <th className="py-2 pr-3">{t('Nombre')}</th>
                <th className="py-2 pr-3 hidden md:table-cell">{t('Ubicación original')}</th>
                <th className="py-2 pr-3 w-24 hidden sm:table-cell">{t('Tamaño')}</th>
                <th className="py-2 pr-3 w-40 hidden lg:table-cell">{t('Eliminado')}</th>
                <th className="py-2 w-24 text-right">{t('Acciones')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const selected = selectedIds.includes(item.id);
                return (
                  <tr
                    key={item.id}
                    className={`border-b border-[var(--border-subtle)]/60 transition-colors ${
                      selected ? 'bg-[var(--bg-active)]' : 'hover:bg-[var(--bg-hover)]/60'
                    }`}
                  >
                    <td className="py-2.5 pl-1">
                      <button
                        type="button"
                        onClick={() => toggleSelect(item.id)}
                        className={`w-4 h-4 rounded-[5px] border flex items-center justify-center ${
                          selected
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {item.is_dir ? (
                          <Folder className="w-4 h-4 text-[var(--accent)] shrink-0" />
                        ) : (
                          <FileIcon className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                        )}
                        <span className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                          {item.name}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-[12px] font-mono text-[var(--text-secondary)] hidden md:table-cell truncate max-w-xs">
                      {item.original_path}
                    </td>
                    <td className="py-2.5 pr-3 text-[12.5px] text-[var(--text-secondary)] hidden sm:table-cell tabular-nums">
                      {formatBytes(item.size)}
                    </td>
                    <td className="py-2.5 pr-3 text-[12px] text-[var(--text-secondary)] hidden lg:table-cell">
                      {formatIsoDate(item.deleted_at, lang)}
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleRestore([item.id])}
                          title={t('Restaurar')}
                          className="p-1.5 rounded-lg text-[var(--accent)] hover:bg-[var(--bg-active)]"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteOne(item)}
                          title={t('Eliminar definitivamente')}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {confirmEmpty && (
        <ConfirmModal
          title={t('Vaciar papelera')}
          message={t('¿Seguro que deseas eliminar definitivamente los {n} elemento(s) de la papelera? Esta acción no se puede deshacer.', { n: items.length })}
          confirmLabel={t('Vaciar papelera')}
          danger
          onClose={() => setConfirmEmpty(false)}
          onConfirm={() => void handleEmpty()}
        />
      )}

      {confirmDeleteOne && (
        <ConfirmModal
          title={t('Eliminar definitivamente')}
          message={t('¿Seguro que deseas eliminar "{name}" para siempre? Esta acción no se puede deshacer.', { name: confirmDeleteOne.name })}
          confirmLabel={t('Eliminar')}
          danger
          onClose={() => setConfirmDeleteOne(null)}
          onConfirm={() => void handleDeleteOne(confirmDeleteOne)}
        />
      )}
    </div>
  );
};
