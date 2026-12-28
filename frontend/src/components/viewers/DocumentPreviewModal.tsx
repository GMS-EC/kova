import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Loader2, Presentation } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import type { FileItem, OfficePreviewResponse } from '../../types';
import { formatBytes, formatDateSpanish, getExtension, getOfficeTypeLabel, isOfficeFile } from '../../utils/format';
import { ModalShell } from '../modals/ModalShell';

interface DocumentPreviewModalProps {
  item: FileItem;
  onClose: () => void;
}

const PREVIEWABLE_EXTS = new Set(['csv', 'tsv', 'docx', 'xlsx']);

function renderDocIcon(name: string) {
  const ext = getExtension(name);
  if (['xls', 'xlsx', 'ods', 'csv', 'tsv'].includes(ext)) {
    return <FileSpreadsheet className="w-10 h-10 text-emerald-600" />;
  }
  if (['ppt', 'pptx', 'odp'].includes(ext)) {
    return <Presentation className="w-10 h-10 text-amber-600" />;
  }
  return <FileText className="w-10 h-10 text-blue-600" />;
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({ item, onClose }) => {
  const { t } = useI18n();
  const ext = getExtension(item.name);
  const canTryPreview = PREVIEWABLE_EXTS.has(ext);
  const office = isOfficeFile(item.name);
  const typeLabel = office ? getOfficeTypeLabel(item.name) : item.mime_type || t('Archivo binario');

  const [loading, setLoading] = useState(canTryPreview);
  const [preview, setPreview] = useState<OfficePreviewResponse | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);

  useEffect(() => {
    if (!canTryPreview) return;
    let active = true;
    setLoading(true);
    api
      .officePreview(item.path)
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch(() => {
        if (active) setPreview(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [item.path, canTryPreview]);

  if (loading) {
    return (
      <ModalShell title={item.name} onClose={onClose} maxWidth="max-w-md">
        <div className="py-10 flex flex-col items-center gap-3 text-[var(--text-secondary)] text-[13px]">
          <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
          <span>{t('Cargando vista previa...')}</span>
        </div>
      </ModalShell>
    );
  }

  if (preview && preview.kind === 'sheet' && preview.sheets && preview.sheets.length > 0) {
    const activeSheet = preview.sheets[Math.min(sheetIdx, preview.sheets.length - 1)];
    return (
      <ModalShell title={item.name} onClose={onClose} maxWidth="max-w-5xl">
        <div className="flex flex-col gap-3 max-h-[72vh]">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              {preview.sheets.map((sh, idx) => (
                <button
                  key={`${sh.name}-${idx}`}
                  type="button"
                  onClick={() => setSheetIdx(idx)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap ${
                    idx === sheetIdx
                      ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {sh.name}
                </button>
              ))}
            </div>
            <a
              href={api.downloadUrl(item.path, false)}
              download={item.name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[12.5px] font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              {t('Descargar')}
            </a>
          </div>

          <div className="overflow-auto border border-[var(--border-subtle)] rounded-xl">
            <table className="w-full text-left border-collapse text-[12px] font-mono">
              <tbody>
                {activeSheet.rows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className={`border-b border-[var(--border-subtle)]/70 ${
                      rIdx === 0 ? 'bg-[var(--bg-sidebar)] font-semibold' : ''
                    }`}
                  >
                    <td className="px-2 py-1.5 text-[var(--text-secondary)] border-r border-[var(--border-subtle)]/70 w-10 text-right select-none">
                      {rIdx + 1}
                    </td>
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="px-2.5 py-1.5 border-r border-[var(--border-subtle)]/50 whitespace-nowrap max-w-[260px] truncate text-[var(--text-primary)]"
                        title={cell}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11.5px] text-[var(--text-secondary)]">
            {t('Vista previa rápida (hasta 200 filas). Descarga el archivo para ver el documento completo.')}
          </p>
        </div>
      </ModalShell>
    );
  }

  if (preview && preview.kind === 'docx' && preview.blocks) {
    return (
      <ModalShell title={item.name} onClose={onClose} maxWidth="max-w-4xl">
        <div className="flex flex-col gap-3 max-h-[72vh]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-[var(--text-secondary)]">
              {t('Vista previa de texto · {size}', { size: formatBytes(item.size) })}
            </span>
            <a
              href={api.downloadUrl(item.path, false)}
              download={item.name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[12.5px] font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              {t('Descargar')}
            </a>
          </div>
          <div className="overflow-y-auto p-5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3 text-[13.5px] leading-relaxed text-[var(--text-primary)]">
            {preview.blocks.length === 0 ? (
              <p className="text-[var(--text-secondary)]">{t('Documento sin texto extraíble.')}</p>
            ) : (
              preview.blocks.map((block, idx) =>
                block.type === 'paragraph' ? (
                  <p key={idx}>{block.text}</p>
                ) : (
                  <div key={idx} className="overflow-x-auto border border-[var(--border-subtle)] rounded-lg">
                    <table className="w-full text-left border-collapse text-[12.5px]">
                      <tbody>
                        {block.rows?.map((row, rIdx) => (
                          <tr key={rIdx} className="border-b border-[var(--border-subtle)]/70">
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-2.5 py-1.5 border-r border-[var(--border-subtle)]/50">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )
            )}
          </div>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell title={t('Vista previa no disponible')} onClose={onClose} maxWidth="max-w-md">
      <div className="flex flex-col items-center text-center gap-4">
        <div className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
          {renderDocIcon(item.name)}
        </div>

        <div className="space-y-1 min-w-0 max-w-full">
          <p className="text-[15px] font-semibold text-[var(--text-primary)] break-all">{item.name}</p>
          <p className="text-[12.5px] text-[var(--text-secondary)]">
            {typeLabel} · {formatBytes(item.size)} · {formatDateSpanish(item.mtime)}
          </p>
        </div>

        <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
          {office
            ? t('Este archivo de Microsoft 365 / Office requiere descargarse para verlo con su formato completo.')
            : t('Este tipo de archivo no tiene vista previa integrada. Puedes descargarlo para abrirlo localmente.')}
        </p>

        <div className="flex items-center justify-center gap-2.5 pt-2 w-full">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {t('Cancelar')}
          </button>
          <a
            href={api.downloadUrl(item.path, false)}
            download={item.name}
            onClick={onClose}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13.5px] font-medium"
          >
            <Download className="w-4 h-4" />
            {t('Descargar archivo')}
          </a>
        </div>
      </div>
    </ModalShell>
  );
};
