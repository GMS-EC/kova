import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, File, Folder, Moon, Sun, Upload } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { formatBytes, formatDateSpanish } from '../../utils/format';
import { ErrorPage, type ErrorVariant } from './ErrorPage';

function classifyShareError(status: number | null, detail: string | null): ErrorVariant {
  const low = (detail || '').toLowerCase();
  if (status === 410) {
    if (low.includes('expir')) return 'expired';
    if (low.includes('límite') || low.includes('limite') || low.includes('limit') || low.includes('descarg')) {
      return 'limit';
    }
    return 'expired';
  }
  if (status === 404) {
    if (low.includes('ya no existe') || low.includes('recurso') || low.includes('archivo no encontrado') || low.includes('subcarpeta')) {
      return 'deleted';
    }
    return 'link_not_found';
  }
  return 'generic';
}

interface PublicShareInfo {
  token: string;
  name: string;
  is_dir: boolean;
  mode?: 'download' | 'upload';
  max_upload_mb?: number | null;
  requires_password: boolean;
  authorized: boolean;
  size?: number;
  current_subpath?: string;
  items?: {
    name: string;
    subpath: string;
    is_dir: boolean;
    size: number;
    mtime: number;
  }[];
}

interface PublicSharePageProps {
  token: string;
}

export const PublicSharePage: React.FC<PublicSharePageProps> = ({ token }) => {
  const { lang, setLang, t } = useI18n();
  const darkMode = useStore((s) => s.darkMode);
  const setDarkMode = useStore((s) => s.setDarkMode);
  const [info, setInfo] = useState<PublicShareInfo | null>(null);
  const [subpath, setSubpath] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState<{ name: string; size: number }[]>([]);

  const load = async (sub = '') => {
    setLoading(true);
    setError(null);
    setErrorStatus(null);
    try {
      const res = await fetch(
        `/api/public/shares/${encodeURIComponent(token)}?subpath=${encodeURIComponent(sub)}`,
        { credentials: 'include' }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorStatus(res.status);
        throw new Error(data.detail || `Error ${res.status}`);
      }
      const data = (await res.json()) as PublicShareInfo;
      setInfo(data);
      setSubpath(sub);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('No se pudo cargar el enlace compartido'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load('');
  }, [token]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch(`/s/${encodeURIComponent(token)}/verify`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || t('Contraseña incorrecta'));
      }
      await load('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Error de verificación'));
    }
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of arr) {
        const form = new FormData();
        form.append('file', file);
        const res = await fetch(`/s/${encodeURIComponent(token)}/upload`, {
          method: 'POST',
          credentials: 'include',
          body: form,
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.detail || t('Error al subir {name}', { name: file.name }));
        }
        const uploaded = (await res.json()) as { name: string; size: number };
        setUploadedFiles((prev) => [{ name: uploaded.name, size: uploaded.size }, ...prev]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Error al subir archivos'));
    } finally {
      setUploading(false);
    }
  };

  const langToggle = (
    <div className="fixed top-4 right-4 z-10 flex items-center gap-2">
      <button
        type="button"
        onClick={() => setDarkMode(!darkMode)}
        title={darkMode ? t('Cambiar a modo claro') : t('Cambiar a modo oscuro')}
        aria-label={darkMode ? t('Cambiar a modo claro') : t('Cambiar a modo oscuro')}
        className="p-1.5 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
      >
        {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
      </button>
      <div className="inline-flex items-center rounded-lg border border-[var(--border-menu)] bg-[var(--bg-elevated)] p-0.5 text-[11.5px] font-semibold">
        <button
          type="button"
          onClick={() => setLang('es')}
          className={`px-2 py-1 rounded-md transition-colors ${
            lang === 'es'
              ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          ES
        </button>
        <button
          type="button"
          onClick={() => setLang('en')}
          className={`px-2 py-1 rounded-md transition-colors ${
            lang === 'en'
              ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          EN
        </button>
      </div>
    </div>
  );

  if (loading && !info) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-sidebar)] text-[var(--text-secondary)]">
        {langToggle}
        {t('Cargando enlace compartido...')}
      </div>
    );
  }

  if (error && !info) {
    return (
      <ErrorPage
        variant={classifyShareError(errorStatus, error)}
        statusCode={errorStatus}
        detail={error}
        onRetry={() => void load('')}
      />
    );
  }

  if (!info) return null;

  if (!info.authorized && info.requires_password) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-sidebar)] px-4">
        {langToggle}
        <div className="max-w-sm w-full bg-[var(--bg-elevated)] rounded-3xl p-8 border border-[var(--border-menu)] menu-shadow">
          <div className="flex flex-col items-center text-center mb-5">
            <img src="/logo.svg" alt="Kova" className="w-16 h-16 mb-2" />
            <span className="text-[18px] font-bold tracking-tight text-[var(--text-primary)] mb-2">
              Kova
            </span>
            <h1 className="text-[16px] font-semibold text-[var(--text-primary)]">{info.name}</h1>
            <p className="text-[13px] text-[var(--text-secondary)] mt-1">
              {t('Este enlace está protegido con contraseña.')}
            </p>
          </div>
          <form onSubmit={handleVerify} className="space-y-3">
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('Contraseña')}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[14px] outline-none focus:border-[var(--primary)]"
            />
            {error && <p className="text-[12.5px] text-red-600">{error}</p>}
            <button
              type="submit"
              className="w-full py-2.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[14px] font-medium"
            >
              {t('Acceder')}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (info.mode === 'upload') {
    return (
      <div className="min-h-screen bg-[var(--bg-sidebar)] py-10 px-4">
        {langToggle}
        <div className="max-w-xl mx-auto bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-3xl overflow-hidden menu-shadow">
          <div className="px-6 py-5 border-b border-[var(--border-subtle)] flex items-center gap-3">
            <img src="/logo.svg" alt="Kova" className="w-10 h-10 shrink-0" />
            <div className="min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                Kova · File Drop
              </span>
              <h1 className="text-[18px] font-bold text-[var(--text-primary)] truncate">{info.name}</h1>
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                {t('Envía archivos a esta carpeta (no podrás ver su contenido).')}
                {info.max_upload_mb ? ` ${t('Máx. {n} MB por archivo.', { n: info.max_upload_mb })}` : ''}
              </p>
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (e.dataTransfer.files?.length) {
                  void handleUploadFiles(e.dataTransfer.files);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-10 flex flex-col items-center justify-center text-center gap-2 cursor-pointer transition-colors ${
                dragging
                  ? 'border-[var(--primary)] bg-[var(--bg-active)]'
                  : 'border-[var(--border-menu)] hover:border-[var(--primary)] hover:bg-[var(--bg-hover)]/50'
              }`}
            >
              <Upload className="w-9 h-9 text-[var(--accent)]" />
              <p className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                {uploading ? t('Subiendo archivos...') : t('Haz clic o arrastra archivos aquí')}
              </p>
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                {t('Se guardarán directamente en el servidor')}
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void handleUploadFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
            </div>

            {error && (
              <p className="text-[13px] text-red-600 bg-red-50 dark:bg-red-950/40 rounded-xl px-3.5 py-2">
                {error}
              </p>
            )}

            {uploadedFiles.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  {t('Archivos enviados ({n})', { n: uploadedFiles.length })}
                </p>
                <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden">
                  {uploadedFiles.map((f, i) => (
                    <div key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 px-3 py-2 text-[13px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        <span className="truncate text-[var(--text-primary)]">{f.name}</span>
                      </div>
                      <span className="text-[12px] text-[var(--text-secondary)] tabular-nums shrink-0">
                        {formatBytes(f.size)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-sidebar)] py-10 px-4">
      {langToggle}
      <div className="max-w-3xl mx-auto bg-[var(--bg-elevated)] border border-[var(--border-menu)] rounded-3xl overflow-hidden menu-shadow">
        <div className="px-6 py-5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/logo.svg" alt="Kova" className="w-10 h-10 shrink-0" />
            <div className="min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">Kova</span>
              <h1 className="text-[18px] font-bold text-[var(--text-primary)] truncate">
                {info.name}
              </h1>
              {!info.is_dir && info.size !== undefined && (
                <p className="text-[13px] text-[var(--text-secondary)]">{formatBytes(info.size)}</p>
              )}
            </div>
          </div>
          <a
            href={`/s/${encodeURIComponent(token)}/download`}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13.5px] font-medium shrink-0"
          >
            <Download className="w-4 h-4" />
            {info.is_dir ? t('Descargar ZIP') : t('Descargar')}
          </a>
        </div>

        {info.is_dir && (
          <div className="p-4">
            {subpath && (
              <button
                type="button"
                onClick={() => {
                  const parts = subpath.split('/').filter(Boolean);
                  parts.pop();
                  void load(parts.join('/'));
                }}
                className="mb-3 text-[13px] text-[var(--primary)] hover:underline"
              >
                {t('← Volver atrás')}
              </button>
            )}
            <div className="divide-y divide-[var(--border-subtle)]">
              {(info.items || []).map((it) => (
                <div
                  key={it.subpath}
                  className="flex items-center justify-between py-2.5 px-2 hover:bg-[var(--bg-hover)] rounded-xl"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (it.is_dir) void load(it.subpath);
                    }}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    {it.is_dir ? (
                      <Folder className="w-5 h-5 text-[var(--primary)] shrink-0" />
                    ) : (
                      <File className="w-5 h-5 text-[var(--text-secondary)] shrink-0" />
                    )}
                    <span className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                      {it.name}
                    </span>
                  </button>
                  <div className="flex items-center gap-4 shrink-0 text-[12px] text-[var(--text-secondary)]">
                    <span className="hidden sm:inline">{formatDateSpanish(it.mtime)}</span>
                    <span className="w-16 text-right tabular-nums">
                      {it.is_dir ? '—' : formatBytes(it.size)}
                    </span>
                    <a
                      href={`/s/${encodeURIComponent(token)}/download?subpath=${encodeURIComponent(it.subpath)}`}
                      className="p-1.5 rounded-lg hover:bg-black/5 text-[var(--primary)]"
                      title={t('Descargar')}
                    >
                      <Download className="w-4 h-4" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
