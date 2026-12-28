import React, { useRef, useState } from 'react';
import { Check, FolderOpen, Link2, Upload } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem } from '../../types';
import { formatBytes, formatDateSpanish } from '../../utils/format';
import { FileTypeIcon } from '../icons/FileTypeIcon';
import { FolderIcon } from '../icons/FolderIcon';

interface FileGridProps {
  items: FileItem[];
  onOpenItem: (item: FileItem) => void;
  onItemContextMenu: (e: React.MouseEvent, item: FileItem) => void;
  onEmptyContextMenu: (e: React.MouseEvent) => void;
  onDropFilesToPath: (destPath: string, paths: string[]) => void;
  onUploadFiles: () => void;
}

export const FileGrid: React.FC<FileGridProps> = React.memo(({
  items,
  onOpenItem,
  onItemContextMenu,
  onEmptyContextMenu,
  onDropFilesToPath,
  onUploadFiles,
}) => {
  const {
    selectedPaths,
    lastSelectedPath,
    singleClickOpen,
    setSelectedPaths,
    toggleSelect,
    clearSelection,
  } = useStore();

  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(200);
  const displayedItems = items.slice(0, visibleLimit);
  const hasMoreItems = items.length > visibleLimit;

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  const handleItemClick = (e: React.MouseEvent, item: FileItem) => {
    e.stopPropagation();
    const isMeta = e.ctrlKey || e.metaKey;
    if (e.shiftKey && lastSelectedPath) {
      const startIdx = items.findIndex((i) => i.path === lastSelectedPath);
      const endIdx = items.findIndex((i) => i.path === item.path);
      if (startIdx >= 0 && endIdx >= 0) {
        const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        const rangePaths = items.slice(from, to + 1).map((i) => i.path);
        setSelectedPaths(rangePaths, item.path);
        return;
      }
    }
    if (isMeta) {
      toggleSelect(item.path, true);
      return;
    }
    if (singleClickOpen) {
      onOpenItem(item);
      return;
    }
    setSelectedPaths([item.path], item.path);
  };

  const handleDragStart = (e: React.DragEvent, item: FileItem) => {
    const paths = selectedPaths.includes(item.path) ? selectedPaths : [item.path];
    e.dataTransfer.setData('application/x-archivos-paths', JSON.stringify(paths));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleMouseDownEmpty = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-file-item="true"]')) return;
    clearSelection();

    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const startX = e.clientX - rect.left + container.scrollLeft;
    const startY = e.clientY - rect.top + container.scrollTop;

    const onMove = (mv: MouseEvent) => {
      const curX = mv.clientX - rect.left + container.scrollLeft;
      const curY = mv.clientY - rect.top + container.scrollTop;
      const x = Math.min(startX, curX);
      const y = Math.min(startY, curY);
      const w = Math.abs(curX - startX);
      const h = Math.abs(curY - startY);
      if (w > 6 || h > 6) {
        setMarquee({ x, y, w, h });
        const selBox = {
          left: Math.min(e.clientX, mv.clientX),
          right: Math.max(e.clientX, mv.clientX),
          top: Math.min(e.clientY, mv.clientY),
          bottom: Math.max(e.clientY, mv.clientY),
        };
        const matched: string[] = [];
        container.querySelectorAll<HTMLElement>('[data-file-item="true"]').forEach((el) => {
          const r = el.getBoundingClientRect();
          const overlaps =
            r.left < selBox.right &&
            r.right > selBox.left &&
            r.top < selBox.bottom &&
            r.bottom > selBox.top;
          if (overlaps && el.dataset.path) {
            matched.push(el.dataset.path);
          }
        });
        setSelectedPaths(matched);
      }
    };

    const onUp = () => {
      setMarquee(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (items.length === 0) {
    return (
      <div
        className="flex-1 flex flex-col items-center justify-center px-6 py-16 text-center select-none"
        onContextMenu={onEmptyContextMenu}
      >
        <div className="w-16 h-16 rounded-2xl bg-[var(--bg-sidebar)] flex items-center justify-center mb-4">
          <FolderOpen className="w-8 h-8 text-[var(--text-secondary)]" strokeWidth={1.6} />
        </div>
        <p className="text-[15px] font-medium text-[var(--text-primary)] mb-1">
          {t('Esta carpeta está vacía')}
        </p>
        <p className="text-[13px] text-[var(--text-secondary)] mb-5">
          {t('Arrastra archivos aquí o utiliza el botón para subir contenido.')}
        </p>
        <button
          type="button"
          onClick={onUploadFiles}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] active:scale-[0.98] text-white text-[13.5px] font-medium transition-all"
        >
          <Upload className="w-4 h-4" />
          {t('Subir archivos')}
        </button>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onMouseDown={handleMouseDownEmpty}
      onContextMenu={(e) => {
        if (!(e.target as HTMLElement).closest('[data-file-item="true"]')) {
          onEmptyContextMenu(e);
        }
      }}
      className="relative flex-1 overflow-y-auto px-3 sm:px-4 md:px-6 pt-2 pb-20 select-none"
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-x-2.5 sm:gap-x-4 gap-y-4 sm:gap-y-6">
        {displayedItems.map((item) => {
          const isSelected = selectedPaths.includes(item.path);
          const isDropTarget = item.is_dir && dragOverFolder === item.path;
          const dateText = formatDateSpanish(item.mtime);
          const tooltip = item.is_dir
            ? `${item.name}\n${dateText}\nPermisos: ${item.mode}`
            : `${item.name}\n${formatBytes(item.size)} · ${dateText}\nPermisos: ${item.mode}`;

          return (
            <div
              key={item.path}
              data-file-item="true"
              data-path={item.path}
              draggable
              onDragStart={(e) => handleDragStart(e, item)}
              onDragOver={(e) => {
                if (item.is_dir && e.dataTransfer.types.includes('application/x-archivos-paths')) {
                  e.preventDefault();
                  setDragOverFolder(item.path);
                }
              }}
              onDragLeave={() => setDragOverFolder(null)}
              onDrop={(e) => {
                if (!item.is_dir) return;
                e.preventDefault();
                setDragOverFolder(null);
                const raw = e.dataTransfer.getData('application/x-archivos-paths');
                if (raw) {
                  try {
                    const paths = JSON.parse(raw) as string[];
                    if (paths.length && !paths.includes(item.path)) {
                      onDropFilesToPath(item.path, paths);
                    }
                  } catch {
                  }
                }
              }}
              onClick={(e) => handleItemClick(e, item)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onOpenItem(item);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!isSelected) setSelectedPaths([item.path], item.path);
                onItemContextMenu(e, item);
              }}
              onTouchStart={(e) => {
                const touch = e.touches[0];
                if (!touch) return;
                const cx = touch.clientX;
                const cy = touch.clientY;
                clearLongPress();
                longPressTimerRef.current = window.setTimeout(() => {
                  if (!isSelected) setSelectedPaths([item.path], item.path);
                  onItemContextMenu(
                    {
                      clientX: cx,
                      clientY: cy,
                      preventDefault: () => undefined,
                      stopPropagation: () => undefined,
                    } as React.MouseEvent,
                    item
                  );
                }, 500);
              }}
              onTouchMove={clearLongPress}
              onTouchEnd={clearLongPress}
              onTouchCancel={clearLongPress}
              title={tooltip}
              style={{ contain: 'layout style' }}
              className={`group relative flex flex-col items-center p-2.5 rounded-xl border cursor-pointer transition-colors ${
                isDropTarget
                  ? 'bg-[var(--bg-active)] border-[var(--accent)] ring-2 ring-[var(--accent-ring)]'
                  : isSelected
                  ? 'bg-[var(--bg-active)] border-[var(--accent)]/40'
                  : 'border-transparent hover:bg-[var(--bg-hover)]/70 hover:border-[var(--border-subtle)]'
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSelect(item.path, true);
                }}
                aria-label={`${t('Seleccionar')} ${item.name}`}
                className={`absolute top-2 left-2 w-5 h-5 sm:w-4 sm:h-4 rounded-[5px] border flex items-center justify-center transition-opacity ${
                  isSelected
                    ? 'opacity-100 bg-[var(--accent)] border-[var(--accent)] text-white'
                    : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 bg-[var(--bg-elevated)]/90 border-slate-300 dark:border-slate-600'
                }`}
              >
                {isSelected && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
              </button>

              <div className="relative h-[74px] flex items-center justify-center mb-1.5">
                {item.is_dir ? (
                  <FolderIcon name={item.name} size={82} />
                ) : (
                  <FileTypeIcon item={item} size={62} />
                )}
                {item.is_symlink && (
                  <span
                    title={item.symlink_target ? `${t('Enlace a')} ${item.symlink_target}` : t('Enlace simbólico')}
                    className={`absolute bottom-0 right-0 p-1 rounded-full border shadow-xs ${
                      item.symlink_broken
                        ? 'bg-red-100 border-red-300 text-red-600 dark:bg-red-950 dark:border-red-800 dark:text-red-400'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-menu)] text-[var(--accent)]'
                    }`}
                  >
                    <Link2 className="w-3 h-3" />
                  </span>
                )}
              </div>

              <span className="w-full text-center text-[13px] font-medium text-[var(--text-primary)] leading-tight line-clamp-2 break-words">
                {item.name}
              </span>

              <span className="w-full text-center text-[11px] text-[var(--text-secondary)] mt-1 truncate">
                {dateText}
              </span>
            </div>
          );
        })}
      </div>

      {hasMoreItems && (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={() => setVisibleLimit((n) => n + 200)}
            className="px-4 py-2 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[13px] font-medium text-[var(--text-primary)]"
          >
            {t('Mostrar más')} ({items.length - visibleLimit} {t('restantes')})
          </button>
        </div>
      )}

      {marquee && (
        <div
          className="pointer-events-none absolute border border-[#0891B2] bg-[#06B6D4]/15 rounded-md"
          style={{
            left: marquee.x,
            top: marquee.y,
            width: marquee.w,
            height: marquee.h,
          }}
        />
      )}
    </div>
  );
});
