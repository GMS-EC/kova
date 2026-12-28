import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import type { FileItem } from '../../types';
import { useStore } from '../../store/useStore';
import { ModalShell } from './ModalShell';

interface BatchRenameModalProps {
  items: FileItem[];
  onClose: () => void;
  onSuccess: () => void;
}

function splitNameExt(name: string, isDir: boolean): [string, string] {
  if (isDir) return [name, ''];
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return [name, ''];
  return [name.slice(0, dot), name.slice(dot)];
}

export const BatchRenameModal: React.FC<BatchRenameModalProps> = ({
  items,
  onClose,
  onSuccess,
}) => {
  const { t } = useI18n();
  const addToast = useStore((s) => s.addToast);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [useNumbering, setUseNumbering] = useState(false);
  const [startNum, setStartNum] = useState(1);
  const [submitting, setSubmitting] = useState(false);

  const preview = useMemo(() => {
    const pad = Math.max(2, String(startNum + items.length).length);
    return items.map((item, idx) => {
      const [stem, ext] = splitNameExt(item.name, item.is_dir);
      let nextStem = stem;
      if (findText) {
        nextStem = nextStem.split(findText).join(replaceText);
      }
      const numSuffix = useNumbering ? `_${String(startNum + idx).padStart(pad, '0')}` : '';
      const newName = `${prefix}${nextStem}${suffix}${numSuffix}${ext}`;
      return { item, newName, changed: newName !== item.name };
    });
  }, [items, findText, replaceText, prefix, suffix, useNumbering, startNum]);

  const changedCount = preview.filter((p) => p.changed).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = preview
      .filter((p) => p.changed)
      .map((p) => ({ path: p.item.path, new_name: p.newName }));
    if (payload.length === 0) {
      onClose();
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.batchRename(payload);
      addToast(t('{n} elemento(s) renombrado(s)', { n: res.renamed.length }), 'success');
      onSuccess();
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo renombrar en lote'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title={t('Renombrar en lote ({n})', { n: items.length })} onClose={onClose} maxWidth="max-w-2xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
          <div>
            <label className="block text-[12px] text-[var(--text-secondary)] mb-1">{t('Buscar')}</label>
            <input
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              placeholder={t('Texto a reemplazar')}
              className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
            />
          </div>
          <div>
            <label className="block text-[12px] text-[var(--text-secondary)] mb-1">{t('Reemplazar con')}</label>
            <input
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder={t('Nuevo texto')}
              className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
            />
          </div>
          <div>
            <label className="block text-[12px] text-[var(--text-secondary)] mb-1">{t('Prefijo')}</label>
            <input
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder={t('ej. 2026_')}
              className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
            />
          </div>
          <div>
            <label className="block text-[12px] text-[var(--text-secondary)] mb-1">{t('Sufijo (antes de extensión)')}</label>
            <input
              value={suffix}
              onChange={(e) => setSuffix(e.target.value)}
              placeholder={t('ej. _final')}
              className="w-full px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[13px]">
          <label className="flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={useNumbering}
              onChange={(e) => setUseNumbering(e.target.checked)}
              className="accent-[var(--primary)]"
            />
            {t('Añadir numeración secuencial')}
          </label>
          {useNumbering && (
            <label className="flex items-center gap-2 text-[var(--text-secondary)]">
              <span>{t('Inicio:')}</span>
              <input
                type="number"
                min={0}
                value={startNum}
                onChange={(e) => setStartNum(Math.max(0, Number(e.target.value) || 0))}
                className="w-20 px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono text-[12.5px]"
              />
            </label>
          )}
        </div>

        <div className="max-h-60 overflow-y-auto border border-[var(--border-subtle)] rounded-xl divide-y divide-[var(--border-subtle)]/60">
          {preview.map((row) => (
            <div key={row.item.path} className="flex items-center gap-2 px-3 py-2 text-[12.5px] font-mono">
              <span className="truncate flex-1 text-[var(--text-secondary)]">{row.item.name}</span>
              <ArrowRight className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0 opacity-60" />
              <span
                className={`truncate flex-1 ${
                  row.changed ? 'text-[var(--accent)] font-medium' : 'text-[var(--text-secondary)] opacity-70'
                }`}
              >
                {row.newName}
              </span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {t('Cancelar')}
          </button>
          <button
            type="submit"
            disabled={submitting || changedCount === 0}
            className="px-4 py-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-50 text-white text-[13px] font-medium"
          >
            {submitting ? t('Renombrando...') : t('Aplicar cambios ({n})', { n: changedCount })}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};
