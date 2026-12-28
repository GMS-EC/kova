import React, { useEffect, useRef } from 'react';
import { FilePlus, FileUp, FolderPlus, FolderUp, Globe, Link2, RefreshCw } from 'lucide-react';
import { useI18n } from '../../i18n';

interface CreateUploadMenuProps {
  open: boolean;
  onClose: () => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onNewSymlink: () => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onRemoteDownload: () => void;
  onRefresh: () => void;
  anchorClassName?: string;
}

export const CreateUploadMenu: React.FC<CreateUploadMenuProps> = ({
  open,
  onClose,
  onNewFile,
  onNewFolder,
  onNewSymlink,
  onUploadFiles,
  onUploadFolder,
  onRemoteDownload,
  onRefresh,
  anchorClassName = 'right-0 top-full mt-2',
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useI18n();

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open, onClose]);

  if (!open) return null;

  const itemCls =
    'w-full flex items-center gap-3 px-4 py-2.5 text-[14px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors rounded-lg text-left';

  return (
    <div
      ref={ref}
      className={`absolute z-40 w-52 bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-2xl menu-shadow p-1.5 ${anchorClassName}`}
    >
      <div className="space-y-0.5">
        <button
          type="button"
          className={itemCls}
          onClick={() => {
            onClose();
            onNewFile();
          }}
        >
          <FilePlus className="w-[18px] h-[18px] text-[var(--text-primary)] opacity-80" strokeWidth={1.8} />
          <span>{t('Nuevo archivo')}</span>
        </button>
        <button
          type="button"
          className={itemCls}
          onClick={() => {
            onClose();
            onNewFolder();
          }}
        >
          <FolderPlus className="w-[18px] h-[18px] text-[var(--text-primary)] opacity-80" strokeWidth={1.8} />
          <span>{t('Nueva carpeta')}</span>
        </button>
        <button
          type="button"
          className={itemCls}
          onClick={() => {
            onClose();
            onNewSymlink();
          }}
        >
          <Link2 className="w-[18px] h-[18px] text-[var(--text-primary)] opacity-80" strokeWidth={1.8} />
          <span>{t('Enlace simbólico')}</span>
        </button>
      </div>

      <div className="my-1.5 border-t border-[var(--border-subtle)] mx-2" />

      <div className="space-y-0.5">
        <button
          type="button"
          className={itemCls}
          onClick={() => {
            onClose();
            onUploadFiles();
          }}
        >
          <FileUp className="w-[18px] h-[18px] text-[var(--text-primary)] opacity-80" strokeWidth={1.8} />
          <span>{t('Subir archivos')}</span>
        </button>
        <button
          type="button"
          className={itemCls}
          onClick={() => {
            onClose();
            onUploadFolder();
          }}
        >
          <FolderUp className="w-[18px] h-[18px] text-[var(--text-primary)] opacity-80" strokeWidth={1.8} />
          <span>{t('Subir carpeta')}</span>
        </button>
        <button
          type="button"
          className={itemCls}
          onClick={() => {
            onClose();
            onRemoteDownload();
          }}
        >
          <Globe className="w-[18px] h-[18px] text-[var(--text-primary)] opacity-80" strokeWidth={1.8} />
          <span>{t('Descargar desde URL')}</span>
        </button>
      </div>

      <div className="my-1.5 border-t border-[var(--border-subtle)] mx-2" />

      <button
        type="button"
        className={itemCls}
        onClick={() => {
          onClose();
          onRefresh();
        }}
      >
        <RefreshCw className="w-[18px] h-[18px] text-[var(--text-primary)] opacity-80" strokeWidth={1.8} />
        <span>{t('Actualizar')}</span>
      </button>
    </div>
  );
};
