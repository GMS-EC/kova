import React from 'react';
import {
  Archive,
  ArrowDownUp,
  Check,
  Columns2,
  Copy,
  Download,
  Edit3,
  FolderInput,
  GitCompare,
  LayoutGrid,
  List,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { SortField } from '../../types';

interface ToolbarProps {
  totalCount: number;
  splitView?: boolean;
  onToggleSplitView?: () => void;
  onBatchRename?: () => void;
  onCompare?: () => void;
  onBatchDownload: () => void;
  onBatchMove: () => void;
  onBatchCopy: () => void;
  onBatchCompress: () => void;
  onBatchDelete: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  totalCount,
  splitView = false,
  onToggleSplitView,
  onBatchRename,
  onCompare,
  onBatchDownload,
  onBatchMove,
  onBatchCopy,
  onBatchCompress,
  onBatchDelete,
}) => {
  const {
    selectedPaths,
    viewMode,
    sortField,
    sortOrder,
    setViewMode,
    setSort,
    selectAll,
    clearSelection,
    searchResults,
  } = useStore();

  const allSelected = totalCount > 0 && selectedPaths.length === totalCount;
  const { t } = useI18n();

  const handleToggleAll = () => {
    if (allSelected) clearSelection();
    else selectAll();
  };

  const handleSortFieldChange = (field: SortField) => {
    if (field === sortField) {
      setSort(field, sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(field, 'asc');
    }
  };

  const batchBtn =
    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors';

  return (
    <div className="px-3 sm:px-4 md:px-6 pt-1 pb-2.5 sm:pb-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
      <div className="flex items-center gap-2 min-w-0 max-w-full overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={handleToggleAll}
          title={allSelected ? t('Deseleccionar todo') : t('Seleccionar todo')}
          className={`w-4 h-4 rounded-[5px] border flex items-center justify-center transition-colors ${
            allSelected
              ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
              : 'border-slate-300 dark:border-slate-600 hover:border-[var(--accent)]'
          }`}
        >
          {allSelected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
        </button>

        {selectedPaths.length > 0 ? (
          <div className="flex items-center gap-1 whitespace-nowrap">
            <span className="text-[13px] font-semibold text-[var(--accent)] mr-1 shrink-0">
              {selectedPaths.length} {t(selectedPaths.length > 1 ? 'seleccionados' : 'seleccionado')}
            </span>
            <span className="text-[var(--border-menu)] shrink-0">·</span>
            <button type="button" onClick={onBatchDownload} className={`${batchBtn} shrink-0 whitespace-nowrap`}>
              <Download className="w-3.5 h-3.5" />
              {t('Descargar')}
            </button>
            <button type="button" onClick={onBatchMove} className={`${batchBtn} shrink-0 whitespace-nowrap`}>
              <FolderInput className="w-3.5 h-3.5" />
              {t('Mover')}
            </button>
            <button type="button" onClick={onBatchCopy} className={`${batchBtn} shrink-0 whitespace-nowrap`}>
              <Copy className="w-3.5 h-3.5" />
              {t('Copiar')}
            </button>
            <button type="button" onClick={onBatchCompress} className={`${batchBtn} shrink-0 whitespace-nowrap`}>
              <Archive className="w-3.5 h-3.5" />
              {t('Comprimir')}
            </button>
            {selectedPaths.length >= 2 && onBatchRename && (
              <button type="button" onClick={onBatchRename} className={`${batchBtn} shrink-0 whitespace-nowrap`}>
                <Edit3 className="w-3.5 h-3.5" />
                {t('Renombrar lote')}
              </button>
            )}
            {selectedPaths.length === 2 && onCompare && (
              <button type="button" onClick={onCompare} className={`${batchBtn} shrink-0 whitespace-nowrap`}>
                <GitCompare className="w-3.5 h-3.5" />
                {t('Comparar')}
              </button>
            )}
            <button
              type="button"
              onClick={onBatchDelete}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12.5px] font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('Eliminar')}
            </button>
          </div>
        ) : (
          <span className="text-[13px] text-[var(--text-secondary)]">
            {totalCount} {t(totalCount === 1 ? 'elemento' : 'elementos')} {t('en total')}
            {searchResults !== null ? ` ${t('(búsqueda)')}` : ''}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12.5px] text-[var(--text-secondary)]">
          <ArrowDownUp className="w-3.5 h-3.5" />
          <select
            value={sortField}
            onChange={(e) => handleSortFieldChange(e.target.value as SortField)}
            className="bg-transparent text-[var(--text-primary)] outline-none cursor-pointer text-[12.5px]"
          >
            <option value="name">{t('Nombre')}</option>
            <option value="date">{t('Fecha')}</option>
            <option value="size">{t('Tamaño')}</option>
            <option value="type">{t('Tipo')}</option>
          </select>
          <button
            type="button"
            onClick={() => setSort(sortField, sortOrder === 'asc' ? 'desc' : 'asc')}
            title={sortOrder === 'asc' ? t('Ascendente') : t('Descendente')}
            className="px-1 py-0.5 rounded hover:bg-[var(--bg-hover)] font-mono text-[10.5px] font-medium text-[var(--text-secondary)]"
          >
            {sortOrder === 'asc' ? 'A–Z' : 'Z–A'}
          </button>
        </div>

        {onToggleSplitView && (
          <button
            type="button"
            onClick={onToggleSplitView}
            title={t('Doble panel')}
            className={`hidden lg:inline-flex items-center p-1.5 rounded-lg border transition-colors ${
              splitView
                ? 'border-[var(--accent)]/50 bg-[var(--bg-active)] text-[var(--text-active)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Columns2 className="w-4 h-4" strokeWidth={1.8} />
          </button>
        )}

        <div className="inline-flex items-center p-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            title={t('Vista cuadrícula')}
            className={`p-1.5 rounded-md transition-colors ${
              viewMode === 'grid'
                ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <LayoutGrid className="w-4 h-4" strokeWidth={1.9} />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            title={t('Vista lista')}
            className={`p-1.5 rounded-md transition-colors ${
              viewMode === 'list'
                ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <List className="w-4 h-4" strokeWidth={1.9} />
          </button>
        </div>
      </div>
    </div>
  );
};
