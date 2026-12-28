import React, { useEffect, useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import type { Extension } from '@codemirror/state';
import { AlertTriangle, CheckCircle2, Code2, Columns2, Eye, History, RotateCcw, Save, Sparkles, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem, FileRevision } from '../../types';
import { isMarkdownFile, renderMarkdownToSafeHtml, validateStructuredText } from '../../utils/editorHelpers';
import { formatBytes, getExtension } from '../../utils/format';
import { ConfirmModal } from '../modals/ConfirmModal';

interface CodeEditorModalProps {
  item: FileItem;
  onClose: () => void;
  onSaved?: () => void;
}

async function loadLanguageExtension(filename: string): Promise<Extension[]> {
  const ext = getExtension(filename);
  try {
    if (ext === 'py') {
      const m = await import('@codemirror/lang-python');
      return [m.python()];
    }
    if (ext === 'json' || ext === 'jsonl') {
      const m = await import('@codemirror/lang-json');
      return [m.json()];
    }
    if (ext === 'yml' || ext === 'yaml') {
      const m = await import('@codemirror/lang-yaml');
      return [m.yaml()];
    }
    if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) {
      const m = await import('@codemirror/lang-javascript');
      return [m.javascript({ jsx: true })];
    }
    if (['ts', 'tsx'].includes(ext)) {
      const m = await import('@codemirror/lang-javascript');
      return [m.javascript({ jsx: true, typescript: true })];
    }
    if (ext === 'css' || ext === 'scss') {
      const m = await import('@codemirror/lang-css');
      return [m.css()];
    }
    if (ext === 'html' || ext === 'htm') {
      const m = await import('@codemirror/lang-html');
      return [m.html()];
    }
    if (ext === 'md' || ext === 'markdown') {
      const m = await import('@codemirror/lang-markdown');
      return [m.markdown()];
    }
    if (ext === 'sql') {
      const m = await import('@codemirror/lang-sql');
      return [m.sql()];
    }
    if (ext === 'xml' || ext === 'svg') {
      const m = await import('@codemirror/lang-xml');
      return [m.xml()];
    }
  } catch {
    return [];
  }
  return [];
}

export const CodeEditorModal: React.FC<CodeEditorModalProps> = ({ item, onClose, onSaved }) => {
  const { t } = useI18n();
  const [content, setContent] = useState('');
  const [original, setOriginal] = useState('');
  const [extensions, setExtensions] = useState<Extension[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [mdMode, setMdMode] = useState<'code' | 'split' | 'preview'>('code');
  const [showHistory, setShowHistory] = useState(false);
  const [revisions, setRevisions] = useState<FileRevision[]>([]);
  const [loadingRevs, setLoadingRevs] = useState(false);
  const { darkMode, addToast } = useStore();

  const toggleHistory = async () => {
    const next = !showHistory;
    setShowHistory(next);
    if (next) {
      setLoadingRevs(true);
      try {
        const res = await api.listRevisions(item.path);
        setRevisions(res.revisions);
      } catch {
        setRevisions([]);
      } finally {
        setLoadingRevs(false);
      }
    }
  };

  const handleRestoreRevision = async (revId: number) => {
    try {
      const res = await api.restoreRevision(revId);
      setContent(res.content);
      setOriginal(res.content);
      addToast(t('Revisión restaurada'), 'success');
      const r2 = await api.listRevisions(item.path);
      setRevisions(r2.revisions);
      if (onSaved) onSaved();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error');
    }
  };

  const dirty = content !== original;
  const isMd = isMarkdownFile(item.name);
  const isJson = getExtension(item.name) === 'json';
  const validation = useMemo(
    () => (loading ? null : validateStructuredText(item.name, content)),
    [item.name, content, loading]
  );
  const markdownHtml = useMemo(
    () => (isMd && mdMode !== 'code' ? renderMarkdownToSafeHtml(content) : ''),
    [isMd, mdMode, content]
  );

  const handleFormatJson = () => {
    if (!isJson || readOnly) return;
    try {
      setContent(JSON.stringify(JSON.parse(content), null, 2));
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('JSON inválido'), 'error');
    }
  };

  useEffect(() => {
    let active = true;
    void loadLanguageExtension(item.name).then((exts) => {
      if (active) setExtensions(exts);
    });
    return () => {
      active = false;
    };
  }, [item.name]);

  const loadFile = async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.readContent(item.path, force);
      if (res.too_large && !force) {
        setTooLarge(true);
        setReadOnly(true);
      } else {
        setTooLarge(res.too_large);
        setReadOnly(res.read_only);
        setContent(res.content);
        setOriginal(res.content);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('No se pudo abrir el archivo'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadFile(false);
  }, [item.path]);

  const handleSave = async () => {
    if (readOnly || saving || !dirty) return;
    setSaving(true);
    try {
      await api.saveContent(item.path, content);
      setOriginal(content);
      addToast(t('Archivo guardado'), 'success');
      if (onSaved) onSaved();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error al guardar'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmClose) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      } else if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/50 backdrop-blur-[2px]">
      <div className="w-full max-w-5xl h-[85vh] bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-3xl menu-shadow flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <div className="min-w-0 flex items-center gap-2">
            <span className="font-semibold text-[14px] text-[var(--text-primary)] truncate">
              {item.name}
            </span>
            {dirty && (
              <span className="w-2 h-2 rounded-full bg-[var(--primary)]" title={t('Cambios sin guardar')} />
            )}
            {readOnly && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                {t('Solo lectura')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {validation && (
              <span
                title={validation.error || undefined}
                className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-medium ${
                  validation.valid
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-red-500/15 text-red-600 dark:text-red-400'
                }`}
              >
                {validation.valid ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" />
                    {validation.kind.toUpperCase()} OK
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3 h-3" />
                    {t('Error de sintaxis')}
                  </>
                )}
              </span>
            )}
            {isJson && !readOnly && validation?.valid && (
              <button
                type="button"
                onClick={handleFormatJson}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Sparkles className="w-3 h-3" />
                {t('Formatear')}
              </button>
            )}
            {isMd && (
              <div className="inline-flex items-center rounded-full border border-[var(--border-subtle)] p-0.5 bg-[var(--bg-canvas)] text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setMdMode('code')}
                  title={t('Código')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${mdMode === 'code' ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium' : 'text-[var(--text-secondary)]'}`}
                >
                  <Code2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setMdMode('split')}
                  title={t('Dividido')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${mdMode === 'split' ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium' : 'text-[var(--text-secondary)]'}`}
                >
                  <Columns2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setMdMode('preview')}
                  title={t('Vista previa')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${mdMode === 'preview' ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium' : 'text-[var(--text-secondary)]'}`}
                >
                  <Eye className="w-3 h-3" />
                </button>
              </div>
            )}
            {!readOnly && (
              <button
                type="button"
                onClick={() => void toggleHistory()}
                title={t('Historial de revisiones')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[12px] ${showHistory ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'}`}
              >
                <History className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('Historial')}</span>
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={!dirty || saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-40 text-white text-[12.5px] font-medium"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? t('Guardando...') : t('Guardar')}
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto flex">
          <div className="flex-1 overflow-auto min-w-0">
          {loading ? (
            <div className="h-full flex items-center justify-center text-[13.5px] text-[var(--text-secondary)]">
              {t('Cargando archivo...')}
            </div>
          ) : error ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center">
              <AlertTriangle className="w-8 h-8 text-amber-500 mb-2" />
              <p className="text-[14px] text-[var(--text-primary)] font-medium">{error}</p>
            </div>
          ) : tooLarge && !content ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center gap-3">
              <AlertTriangle className="w-8 h-8 text-amber-500" />
              <p className="text-[14.5px] font-medium text-[var(--text-primary)]">
                {t('Este archivo es grande ({size})', { size: formatBytes(item.size) })}
              </p>
              <p className="text-[13px] text-[var(--text-secondary)] max-w-sm">
                {t('Para proteger el rendimiento, puedes abrir los primeros MB en modo solo lectura.')}
              </p>
              <button
                type="button"
                onClick={() => void loadFile(true)}
                className="px-4 py-2 rounded-full bg-[var(--primary)] text-white text-[13px] font-medium"
              >
                {t('Abrir en solo lectura')}
              </button>
            </div>
          ) : isMd && mdMode !== 'code' ? (
            <div className={`h-full grid ${mdMode === 'split' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
              {mdMode === 'split' && (
                <div className="h-full overflow-auto border-r border-[var(--border-subtle)]">
                  <CodeMirror
                    value={content}
                    height="100%"
                    className="h-full text-[13.5px]"
                    theme={darkMode ? 'dark' : 'light'}
                    extensions={extensions}
                    editable={!readOnly}
                    onChange={(val) => setContent(val)}
                  />
                </div>
              )}
              <article
                className="h-full overflow-auto p-6 prose-kova text-[14px] leading-relaxed text-[var(--text-primary)] space-y-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:text-lg [&_h3]:font-semibold [&_code]:font-mono [&_code]:text-[12.5px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-[var(--bg-sidebar)] [&_pre]:p-3.5 [&_pre]:rounded-xl [&_pre]:bg-[var(--bg-sidebar)] [&_pre]:overflow-x-auto [&_pre_code]:p-0 [&_a]:text-[var(--accent)] [&_a]:underline [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--accent)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--text-secondary)] [&_hr]:border-[var(--border-subtle)]"
                dangerouslySetInnerHTML={{ __html: markdownHtml }}
              />
            </div>
          ) : (
            <div className="h-full flex flex-col">
              {validation && !validation.valid && validation.error && (
                <div className="px-4 py-1.5 text-[12px] bg-red-500/10 text-red-600 dark:text-red-400 border-b border-red-500/20 font-mono truncate">
                  {validation.error}
                </div>
              )}
              <div className="flex-1 overflow-auto">
                <CodeMirror
                  value={content}
                  height="100%"
                  className="h-full text-[13.5px]"
                  theme={darkMode ? 'dark' : 'light'}
                  extensions={extensions}
                  editable={!readOnly}
                  onChange={(val) => setContent(val)}
                />
              </div>
            </div>
          )}
          </div>
          {showHistory && (
            <aside className="w-64 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-y-auto p-3 space-y-2">
              <p className="text-[12px] font-semibold text-[var(--text-primary)]">{t('Historial de revisiones')}</p>
              {loadingRevs ? (
                <p className="text-[12px] text-[var(--text-secondary)]">{t('Cargando...')}</p>
              ) : revisions.length === 0 ? (
                <p className="text-[12px] text-[var(--text-secondary)]">{t('Sin revisiones anteriores.')}</p>
              ) : (
                revisions.map((rev) => (
                  <div key={rev.id} className="p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1">
                    <p className="text-[11px] font-mono text-[var(--text-primary)]">
                      {rev.created_at.slice(0, 19).replace('T', ' ')}
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {rev.username || '—'} · {formatBytes(rev.size)}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleRestoreRevision(rev.id)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--bg-active)] text-[var(--accent)] text-[11px] font-medium hover:opacity-90"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {t('Restaurar')}
                    </button>
                  </div>
                ))
              )}
            </aside>
          )}
        </div>
      </div>

      {confirmClose && (
        <ConfirmModal
          title={t('Cambios sin guardar')}
          message={t('Tienes cambios sin guardar en este archivo. ¿Seguro que deseas cerrar y descartarlos?')}
          confirmLabel={t('Descartar cambios')}
          danger
          onClose={() => setConfirmClose(false)}
          onConfirm={() => onClose()}
        />
      )}
    </div>
  );
};
