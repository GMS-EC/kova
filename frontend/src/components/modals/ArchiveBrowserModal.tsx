import React, { useEffect, useState } from 'react';
import { Archive, Download, File as FileIcon, Folder } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { ArchiveEntry, FileItem } from '../../types';
import { formatBytes } from '../../utils/format';
import { ModalShell } from './ModalShell';

interface ArchiveBrowserModalProps {
  item: FileItem;
  currentPath: string;
  onExtracted: () => void;
  onClose: () => void;
}

export const ArchiveBrowserModal: React.FC<ArchiveBrowserModalProps> = ({
  item,
  currentPath,
  onExtracted,
  onClose,
}) => {
  const { t } = useI18n();
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const addToast = useStore((s) => s.addToast);

  useEffect(() => {
    let active = true;
    void api
      .archiveList(item.path)
      .then((res) => {
        if (active) setEntries(res.entries);
      })
      .catch((err) => {
        if (active) addToast(err instanceof Error ? err.message : t('No se pudo leer el archivo'), 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [item.path]);

  const handleExtractAll = async () => {
    try {
      await api.extract(item.path, currentPath);
      addToast(t('Extracción iniciada'), 'info');
      onExtracted();
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo extraer'), 'error');
    }
  };

  return (
    <ModalShell title={t('Contenido: {name}', { name: item.name })} onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-4">
        <div className="flex items-center justify-between text-[12.5px] text-[var(--text-secondary)]">
          <span>{t('{n} entrada(s)', { n: entries.length })}</span>
          <button
            type="button"
            onClick={() => void handleExtractAll()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[12.5px] font-medium"
          >
            <Archive className="w-3.5 h-3.5" />
            {t('Extraer todo aquí')}
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto rounded-2xl border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]/60">
          {loading ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-secondary)]">{t('Leyendo archivo...')}</div>
          ) : entries.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-secondary)]">{t('Archivo vacío.')}</div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.name}
                className="flex items-center justify-between gap-3 px-3.5 py-2 text-[13px] hover:bg-[var(--bg-hover)]/50"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {entry.is_dir ? (
                    <Folder className="w-4 h-4 text-[var(--accent)] shrink-0" />
                  ) : (
                    <FileIcon className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                  )}
                  <span className="font-mono text-[12px] text-[var(--text-primary)] truncate">
                    {entry.name}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!entry.is_dir && (
                    <>
                      <span className="text-[11.5px] text-[var(--text-secondary)] tabular-nums">
                        {formatBytes(entry.size)}
                      </span>
                      <a
                        href={api.archiveDownloadEntryUrl(item.path, entry.name)}
                        title={t('Descargar archivo')}
                        className="p-1 rounded-lg hover:bg-[var(--bg-active)] text-[var(--accent)]"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </ModalShell>
  );
};
