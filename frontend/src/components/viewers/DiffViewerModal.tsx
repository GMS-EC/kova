import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, Columns2, List, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import type { FileItem } from '../../types';
import { computeLineDiff } from '../../utils/diff';

interface DiffViewerModalProps {
  left: FileItem;
  right: FileItem;
  onClose: () => void;
}

export const DiffViewerModal: React.FC<DiffViewerModalProps> = ({ left, right, onClose }) => {
  const { t } = useI18n();
  const [swapped, setSwapped] = useState(false);
  const [mode, setMode] = useState<'unified' | 'side'>('unified');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [leftText, setLeftText] = useState('');
  const [rightText, setRightText] = useState('');

  const fileA = swapped ? right : left;
  const fileB = swapped ? left : right;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([api.readContent(fileA.path, true), api.readContent(fileB.path, true)])
      .then(([resA, resB]) => {
        if (!active) return;
        setLeftText(resA.content);
        setRightText(resB.content);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t('No se pudieron comparar los archivos'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fileA.path, fileB.path, t]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const diff = useMemo(() => computeLineDiff(leftText, rightText), [leftText, rightText]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/50 backdrop-blur-[2px]">
      <div className="w-full max-w-6xl h-[86vh] bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-3xl menu-shadow flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex-wrap">
          <div className="min-w-0 flex items-center gap-2 text-[13px]">
            <span className="font-semibold text-[var(--text-primary)] truncate max-w-[180px]" title={fileA.path}>
              {fileA.name}
            </span>
            <span className="text-[var(--text-secondary)]">⇄</span>
            <span className="font-semibold text-[var(--text-primary)] truncate max-w-[180px]" title={fileB.path}>
              {fileB.name}
            </span>
            {!loading && !error && (
              <span className="ml-2 inline-flex items-center gap-1.5 font-mono text-[11.5px]">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  +{diff.stats.added}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-red-600 dark:text-red-400">
                  -{diff.stats.removed}
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSwapped((v) => !v)}
              title={t('Invertir orden')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>
            <div className="inline-flex items-center rounded-full border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-[11.5px]">
              <button
                type="button"
                onClick={() => setMode('unified')}
                title={t('Vista unificada')}
                className={`p-1 rounded-full ${mode === 'unified' ? 'bg-[var(--bg-active)] text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setMode('side')}
                title={t('Lado a lado')}
                className={`p-1 rounded-full ${mode === 'side' ? 'bg-[var(--bg-active)] text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`}
              >
                <Columns2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto font-mono text-[12.5px] leading-5">
          {loading ? (
            <div className="h-full flex items-center justify-center font-sans text-[13.5px] text-[var(--text-secondary)]">
              {t('Comparando archivos...')}
            </div>
          ) : error ? (
            <div className="h-full flex flex-col items-center justify-center font-sans p-6 text-center gap-2">
              <AlertTriangle className="w-8 h-8 text-amber-500" />
              <p className="text-[14px] text-[var(--text-primary)]">{error}</p>
            </div>
          ) : diff.stats.added === 0 && diff.stats.removed === 0 ? (
            <div className="h-full flex items-center justify-center font-sans text-[14px] text-emerald-600 dark:text-emerald-400">
              {t('Los archivos son idénticos')}
            </div>
          ) : mode === 'unified' ? (
            <div className="min-w-max">
              {diff.rows.map((row, idx) => (
                <div
                  key={idx}
                  className={`flex px-3 whitespace-pre ${
                    row.type === 'add'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : row.type === 'remove'
                        ? 'bg-red-500/12 text-red-700 dark:text-red-300'
                        : 'text-[var(--text-primary)]'
                  }`}
                >
                  <span className="w-10 pr-2 text-right select-none text-[var(--text-secondary)] opacity-60">
                    {row.leftLine ?? ''}
                  </span>
                  <span className="w-10 pr-2 text-right select-none text-[var(--text-secondary)] opacity-60">
                    {row.rightLine ?? ''}
                  </span>
                  <span className="w-5 select-none font-bold">
                    {row.type === 'add' ? '+' : row.type === 'remove' ? '-' : ' '}
                  </span>
                  <span className="flex-1">{row.text}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 divide-x divide-[var(--border-subtle)] min-w-max">
              <div>
                {diff.rows
                  .filter((r) => r.type !== 'add')
                  .map((row, idx) => (
                    <div
                      key={idx}
                      className={`flex px-3 whitespace-pre ${
                        row.type === 'remove'
                          ? 'bg-red-500/12 text-red-700 dark:text-red-300'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="w-10 pr-2 text-right select-none text-[var(--text-secondary)] opacity-60">
                        {row.leftLine ?? ''}
                      </span>
                      <span className="flex-1">{row.text}</span>
                    </div>
                  ))}
              </div>
              <div>
                {diff.rows
                  .filter((r) => r.type !== 'remove')
                  .map((row, idx) => (
                    <div
                      key={idx}
                      className={`flex px-3 whitespace-pre ${
                        row.type === 'add'
                          ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="w-10 pr-2 text-right select-none text-[var(--text-secondary)] opacity-60">
                        {row.rightLine ?? ''}
                      </span>
                      <span className="flex-1">{row.text}</span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
