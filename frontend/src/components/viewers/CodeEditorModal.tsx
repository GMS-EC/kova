import React, { useEffect, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import type { Extension } from '@codemirror/state';
import { AlertTriangle, Save, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem } from '../../types';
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
  const { darkMode, addToast } = useStore();

  const dirty = content !== original;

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

          <div className="flex items-center gap-2">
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

        <div className="flex-1 overflow-auto">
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
          ) : (
            <CodeMirror
              value={content}
              height="100%"
              className="h-full text-[13.5px]"
              theme={darkMode ? 'dark' : 'light'}
              extensions={extensions}
              editable={!readOnly}
              onChange={(val) => setContent(val)}
            />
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
