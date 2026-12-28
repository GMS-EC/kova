import React from 'react';
import { Check, Download, Link2, MoreVertical } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem } from '../../types';
import { formatBytes, formatDateSpanish } from '../../utils/format';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { FolderIcon } from '../icons/FolderIcon';

interface FileListProps {
  items: FileItem[];
  onOpenItem: (item: FileItem) => void;
  onItemContextMenu: (e: React.MouseEvent, item: FileItem) => void;
  onEmptyContextMenu: (e: React.MouseEvent) => void;
}

export const FileList: React.FC<FileListProps> = React.memo(({
  items,
  onOpenItem,
  onItemContextMenu,
  onEmptyContextMenu,
}) => {
  const { selectedPaths, toggleSelect, setSelectedPaths, singleClickOpen } = useStore();
  const { t } = useI18n();

  return (
    <div
      className="flex-1 overflow-y-auto px-3 sm:px-4 md:px-6 pb-20 select-none"
      onContextMenu={(e) => {
        if (!(e.target as HTMLElement).closest('tr[data-file-item="true"]')) {
          onEmptyContextMenu(e);
        }
      }}
    >
      <table className="w-full text-left border-collapse">
        <thead className="sticky top-0 bg-[var(--bg-sidebar)] z-10 border-b border-[var(--border-subtle)]">
          <tr className="text-[12px] font-medium text-[var(--text-secondary)]">
            <th className="py-2.5 pl-2 w-8" />
            <th className="py-2.5 pr-4">{t('Nombre')}</th>
            <th className="py-2.5 pr-4 w-28 hidden sm:table-cell">{t('Tamaño')}</th>
            <th className="py-2.5 pr-4 w-28 hidden md:table-cell">{t('Permisos')}</th>
            <th className="py-2.5 pr-4 w-48 hidden sm:table-cell">{t('Modificado')}</th>
            <th className="py-2.5 w-20 text-right pr-2">{t('Acciones')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const isSelected = selectedPaths.includes(item.path);
            return (
              <tr
                key={item.path}
                data-file-item="true"
                onClick={(e) => {
                  const isMeta = e.ctrlKey || e.metaKey;
                  if (isMeta) {
                    toggleSelect(item.path, true);
                  } else if (singleClickOpen) {
                    onOpenItem(item);
                  } else {
                    setSelectedPaths([item.path], item.path);
                  }
                }}
                onDoubleClick={() => onOpenItem(item)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!isSelected) setSelectedPaths([item.path], item.path);
                  onItemContextMenu(e, item);
                }}
                className={`group border-b border-[var(--border-subtle)]/60 cursor-pointer transition-colors ${
                  isSelected ? 'bg-[var(--bg-active)]' : 'hover:bg-[var(--bg-hover)]/70'
                }`}
              >
                <td className="py-2 pl-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelect(item.path, true);
                    }}
                    className={`w-4 h-4 rounded-[5px] border flex items-center justify-center ${
                      isSelected
                        ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {isSelected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
                  </button>
                </td>
                <td className="py-2 pr-2 sm:pr-4 max-w-0 w-full sm:w-auto sm:max-w-none">
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                    {item.is_dir ? (
                      <FolderIcon name={item.name} size={28} className="shrink-0" />
                    ) : (
                      <FileTypeIcon item={item} size={26} />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                          {item.name}
                        </span>
                        {item.is_symlink && (
                          <Link2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              item.symlink_broken ? 'text-red-500' : 'text-[var(--accent)]'
                            }`}
                          />
                        )}
                      </div>
                      <p className="sm:hidden text-[11px] text-[var(--text-secondary)] truncate tabular-nums">
                        {item.is_dir ? formatDateSpanish(item.mtime) : `${formatBytes(item.size)} · ${formatDateSpanish(item.mtime)}`}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="py-2 pr-4 font-mono text-[12px] text-[var(--text-secondary)] hidden sm:table-cell tabular-nums">
                  {item.is_dir ? '—' : formatBytes(item.size)}
                </td>
                <td className="py-2 pr-4 text-[12px] font-mono text-[var(--text-secondary)] hidden md:table-cell">
                  {item.mode}
                </td>
                <td className="py-2 pr-4 text-[12.5px] text-[var(--text-secondary)] hidden sm:table-cell">
                  {formatDateSpanish(item.mtime)}
                </td>
                <td className="py-2 pr-1 sm:pr-2 text-right">
                  <div className="inline-flex items-center gap-0.5 sm:gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <a
                      href={api.downloadUrl(item.path, false)}
                      onClick={(e) => e.stopPropagation()}
                      title={t('Descargar')}
                      className="p-2 sm:p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedPaths([item.path], item.path);
                        onItemContextMenu(e, item);
                      }}
                      title={t('Más acciones')}
                      className="p-2 sm:p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <MoreVertical className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});
