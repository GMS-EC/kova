import React, { useEffect } from 'react';
import { Download, ExternalLink, FileText, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import type { FileItem } from '../../types';

interface PdfViewerProps {
  item: FileItem;
  onClose: () => void;
}

export const PdfViewer: React.FC<PdfViewerProps> = ({ item, onClose }) => {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const inlineUrl = api.downloadUrl(item.path, true);
  const downloadUrl = api.downloadUrl(item.path, false);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 md:p-6">
      <div className="w-full max-w-5xl h-[88vh] bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-3xl overflow-hidden flex flex-col menu-shadow">
        <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-red-500 shrink-0" />
            <span className="truncate font-semibold text-[14px] text-[var(--text-primary)]">
              {item.name}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={inlineUrl}
              target="_blank"
              rel="noreferrer"
              className="p-1.5 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              title={t('Abrir en nueva pestaña')}
            >
              <ExternalLink className="w-4 h-4" />
            </a>
            <a
              href={downloadUrl}
              className="p-1.5 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              title={t('Descargar PDF')}
            >
              <Download className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              title={t('Cerrar (Esc)')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <object data={inlineUrl} type="application/pdf" className="flex-1 w-full bg-white">
          <div className="h-full flex flex-col items-center justify-center p-8 text-center gap-4 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
            <FileText className="w-12 h-12 text-red-500 opacity-80" />
            <div className="space-y-1 max-w-md">
              <p className="text-[15px] font-semibold">
                {t('Tu navegador no admite la vista previa incrustada de PDF')}
              </p>
              <p className="text-[13px] text-[var(--text-secondary)]">
                {t('Puedes abrirlo en una nueva pestaña o descargarlo directamente para verlo.')}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <a
                href={inlineUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-[var(--border-menu)] hover:bg-[var(--bg-hover)] text-[13.5px] font-medium"
              >
                <ExternalLink className="w-4 h-4" />
                {t('Abrir en nueva pestaña')}
              </a>
              <a
                href={downloadUrl}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13.5px] font-medium"
              >
                <Download className="w-4 h-4" />
                {t('Descargar PDF')}
              </a>
            </div>
          </div>
        </object>
      </div>
    </div>
  );
};
