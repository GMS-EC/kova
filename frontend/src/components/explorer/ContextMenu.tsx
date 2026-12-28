import React, { useEffect, useRef } from 'react';
import {
  Archive,
  ClipboardPaste,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FilePlus,
  FileUp,
  FolderInput,
  FolderPlus,
  FolderUp,
  Info,
  Link2,
  PieChart,
  Pin,
  PinOff,
  RefreshCw,
  Scissors,
  ScrollText,
  Share2,
  Tag,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import type { FileItem } from '../../types';

export interface ContextMenuState {
  x: number;
  y: number;
  item: FileItem | null;
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  isPinned: boolean;
  hasClipboard: boolean;
  onClose: () => void;
  onOpen: (item: FileItem) => void;
  onPreview: (item: FileItem) => void;
  onDownload: (item: FileItem) => void;
  onRename: (item: FileItem) => void;
  onCut: (item: FileItem) => void;
  onCopy: (item: FileItem) => void;
  onDuplicate: (item: FileItem) => void;
  onMoveTo: (item: FileItem) => void;
  onCompress: (item: FileItem) => void;
  onBrowseArchive: (item: FileItem) => void;
  onExtract: (item: FileItem) => void;
  onViewLog: (item: FileItem) => void;
  onOpenTerminal?: (item: FileItem) => void;
  onShare: (item: FileItem) => void;
  onTogglePin: (item: FileItem) => void;
  onAnalyzeDiskUsage: (item: FileItem) => void;
  onFindDuplicates: (item: FileItem) => void;
  onCopyPath: (item: FileItem) => void;
  onTags?: (item: FileItem) => void;
  onProperties: (item: FileItem) => void;
  onDelete: (item: FileItem) => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onNewSymlink: () => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onPaste: () => void;
  onRefresh: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  isPinned,
  hasClipboard,
  onClose,
  onOpen,
  onPreview,
  onDownload,
  onRename,
  onCut,
  onCopy,
  onDuplicate,
  onMoveTo,
  onCompress,
  onBrowseArchive,
  onExtract,
  onViewLog,
  onOpenTerminal,
  onShare,
  onTogglePin,
  onAnalyzeDiskUsage,
  onFindDuplicates,
  onCopyPath,
  onTags,
  onProperties,
  onDelete,
  onNewFile,
  onNewFolder,
  onNewSymlink,
  onUploadFiles,
  onUploadFolder,
  onPaste,
  onRefresh,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useI18n();

  useEffect(() => {
    if (!menu) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const menuW = 228;
  const estH = menu.item ? 430 : 250;
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - menuW - 8));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - estH - 8));

  const btnCls =
    'w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-md text-left transition-colors';
  const divider = <div className="my-1 border-t border-[var(--border-subtle)] mx-2" />;

  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return (
    <div
      ref={ref}
      style={{ left, top, width: menuW }}
      className="fixed z-50 bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-xl menu-shadow p-1 max-h-[85vh] overflow-y-auto"
    >
      {menu.item ? (
        <>
          <button type="button" className={btnCls} onClick={act(() => onOpen(menu.item!))}>
            <ExternalLink className="w-4 h-4 opacity-75" />
            <span>{t('Abrir')}</span>
          </button>
          {!menu.item.is_dir && (
            <button type="button" className={btnCls} onClick={act(() => onPreview(menu.item!))}>
              <Eye className="w-4 h-4 opacity-75" />
              <span>{t('Vista previa / Editar')}</span>
            </button>
          )}
          <button type="button" className={btnCls} onClick={act(() => onDownload(menu.item!))}>
            <Download className="w-4 h-4 opacity-75" />
            <span>{menu.item.is_dir ? t('Descargar (.zip)') : t('Descargar')}</span>
          </button>

          {divider}

          <button type="button" className={btnCls} onClick={act(() => onRename(menu.item!))}>
            <Edit3 className="w-4 h-4 opacity-75" />
            <span>{t('Renombrar')}</span>
          </button>
          <button type="button" className={btnCls} onClick={act(() => onCut(menu.item!))}>
            <Scissors className="w-4 h-4 opacity-75" />
            <span>{t('Cortar')}</span>
          </button>
          <button type="button" className={btnCls} onClick={act(() => onCopy(menu.item!))}>
            <Copy className="w-4 h-4 opacity-75" />
            <span>{t('Copiar')}</span>
          </button>
          <button type="button" className={btnCls} onClick={act(() => onDuplicate(menu.item!))}>
            <Copy className="w-4 h-4 opacity-75" />
            <span>{t('Duplicar')}</span>
          </button>
          <button type="button" className={btnCls} onClick={act(() => onMoveTo(menu.item!))}>
            <FolderInput className="w-4 h-4 opacity-75" />
            <span>{t('Mover a...')}</span>
          </button>

          {divider}

          <button type="button" className={btnCls} onClick={act(() => onCompress(menu.item!))}>
            <Archive className="w-4 h-4 opacity-75" />
            <span>{t('Comprimir')}</span>
          </button>
          {menu.item.is_archive && (
            <>
              <button type="button" className={btnCls} onClick={act(() => onBrowseArchive(menu.item!))}>
                <Eye className="w-4 h-4 opacity-75" />
                <span>{t('Explorar contenido')}</span>
              </button>
              <button type="button" className={btnCls} onClick={act(() => onExtract(menu.item!))}>
                <Archive className="w-4 h-4 opacity-75" />
                <span>{t('Extraer aquí')}</span>
              </button>
            </>
          )}
          {!menu.item.is_dir && menu.item.is_editable && (
            <button type="button" className={btnCls} onClick={act(() => onViewLog(menu.item!))}>
              <ScrollText className="w-4 h-4 opacity-75" />
              <span>{t('Ver log en vivo (tail -f)')}</span>
            </button>
          )}
          {menu.item.is_dir && onOpenTerminal && (
            <button type="button" className={btnCls} onClick={act(() => onOpenTerminal(menu.item!))}>
              <Terminal className="w-4 h-4 opacity-75" />
              <span>{t('Abrir terminal aquí')}</span>
            </button>
          )}
          <button type="button" className={btnCls} onClick={act(() => onShare(menu.item!))}>
            <Share2 className="w-4 h-4 opacity-75" />
            <span>{t('Compartir enlace')}</span>
          </button>
          {menu.item.is_dir && (
            <>
              <button type="button" className={btnCls} onClick={act(() => onTogglePin(menu.item!))}>
                {isPinned ? <PinOff className="w-4 h-4 opacity-75" /> : <Pin className="w-4 h-4 opacity-75" />}
                <span>{isPinned ? t('Desanclar de barra lateral') : t('Anclar en barra lateral')}</span>
              </button>
              <button type="button" className={btnCls} onClick={act(() => onAnalyzeDiskUsage(menu.item!))}>
                <PieChart className="w-4 h-4 opacity-75" />
                <span>{t('Analizar espacio')}</span>
              </button>
              <button type="button" className={btnCls} onClick={act(() => onFindDuplicates(menu.item!))}>
                <Copy className="w-4 h-4 opacity-75" />
                <span>{t('Buscar duplicados')}</span>
              </button>
            </>
          )}

          {divider}

          <button type="button" className={btnCls} onClick={act(() => onCopyPath(menu.item!))}>
            <Link2 className="w-4 h-4 opacity-75" />
            <span>{t('Copiar ruta')}</span>
          </button>
          {onTags && (
            <button type="button" className={btnCls} onClick={act(() => onTags(menu.item!))}>
              <Tag className="w-4 h-4 opacity-75" />
              <span>{t('Etiquetas')}</span>
            </button>
          )}
          <button type="button" className={btnCls} onClick={act(() => onProperties(menu.item!))}>
            <Info className="w-4 h-4 opacity-75" />
            <span>{t('Propiedades y permisos')}</span>
          </button>

          {divider}

          <button
            type="button"
            className="w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg text-left transition-colors"
            onClick={act(() => onDelete(menu.item!))}
          >
            <Trash2 className="w-4 h-4" />
            <span>{t('Eliminar')}</span>
          </button>
        </>
      ) : (
        <>
          <button type="button" className={btnCls} onClick={act(onNewFile)}>
            <FilePlus className="w-4 h-4 opacity-75" />
            <span>{t('Nuevo archivo')}</span>
          </button>
          <button type="button" className={btnCls} onClick={act(onNewFolder)}>
            <FolderPlus className="w-4 h-4 opacity-75" />
            <span>{t('Nueva carpeta')}</span>
          </button>
          <button type="button" className={btnCls} onClick={act(onNewSymlink)}>
            <Link2 className="w-4 h-4 opacity-75" />
            <span>{t('Nuevo enlace simbólico')}</span>
          </button>
          {divider}
          <button type="button" className={btnCls} onClick={act(onUploadFiles)}>
            <FileUp className="w-4 h-4 opacity-75" />
            <span>{t('Subir archivos')}</span>
          </button>
          <button type="button" className={btnCls} onClick={act(onUploadFolder)}>
            <FolderUp className="w-4 h-4 opacity-75" />
            <span>{t('Subir carpeta')}</span>
          </button>
          {hasClipboard && (
            <>
              {divider}
              <button type="button" className={btnCls} onClick={act(onPaste)}>
                <ClipboardPaste className="w-4 h-4 opacity-75" />
                <span>{t('Pegar aquí')}</span>
              </button>
            </>
          )}
          {divider}
          <button type="button" className={btnCls} onClick={act(onRefresh)}>
            <RefreshCw className="w-4 h-4 opacity-75" />
            <span>{t('Actualizar')}</span>
          </button>
        </>
      )}
    </div>
  );
};
