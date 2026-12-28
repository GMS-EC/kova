import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { FileItem, ShareRecord } from '../../types';
import { copyToClipboard } from '../../utils/compat';
import { ModalShell } from './ModalShell';

interface CreateShareModalProps {
  item: FileItem;
  onCreated?: (share: ShareRecord) => void;
  onClose: () => void;
}

const SYSTEM_DIRS = new Set([
  '/',
  '/host',
  '/etc',
  '/boot',
  '/dev',
  '/proc',
  '/sys',
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/var',
  '/root',
  '/run',
  '/opt',
  '/srv',
]);

function isSystemPath(rawPath: string, rootDir?: string): boolean {
  const norm = rawPath.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  const lower = norm.toLowerCase();
  if (lower === 'c:/windows' || lower.startsWith('c:/windows/')) return true;

  if (rootDir) {
    const rootNorm = rootDir.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
    if (norm === rootNorm) return true;
  }

  const strippedHost = norm.startsWith('/host/') ? norm.slice(5) : norm;
  if (SYSTEM_DIRS.has(norm) || SYSTEM_DIRS.has(strippedHost)) return true;

  for (const dir of SYSTEM_DIRS) {
    if (dir === '/' || dir === '/host') continue;
    if (strippedHost.startsWith(`${dir}/`)) return true;
  }
  return false;
}

export const CreateShareModal: React.FC<CreateShareModalProps> = ({ item, onCreated, onClose }) => {
  const { t } = useI18n();
  const [name, setName] = useState(item.name);
  const [password, setPassword] = useState('');
  const [expiresHours, setExpiresHours] = useState<string>('24');
  const [maxDownloads, setMaxDownloads] = useState<string>('');
  const [mode, setMode] = useState<'download' | 'upload'>('download');
  const [maxUploadMb, setMaxUploadMb] = useState<string>('500');
  const [saving, setSaving] = useState(false);
  const addToast = useStore((s) => s.addToast);
  const systemInfo = useStore((s) => s.systemInfo);

  const showSystemWarning = isSystemPath(item.path, systemInfo?.root_dir);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.createShare({
        path: item.path,
        name: name.trim() || item.name,
        password: password.trim() || undefined,
        expires_hours: expiresHours ? Number(expiresHours) : null,
        max_downloads: maxDownloads ? Number(maxDownloads) : null,
        mode: item.is_dir ? mode : 'download',
        max_upload_mb: item.is_dir && mode === 'upload' && maxUploadMb ? Number(maxUploadMb) : null,
      });
      const url = `${window.location.origin}/s/${res.share.token}`;
      await copyToClipboard(url);
      addToast(t('Enlace creado y copiado al portapapeles'), 'success');
      if (onCreated) onCreated(res.share);
      onClose();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo crear el enlace'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title={t('Compartir enlace HTTP')} onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        {showSystemWarning && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/70 text-[12.5px] text-amber-800 dark:text-amber-200 leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>{t('Atención:')}</strong> {t('estás compartiendo una carpeta del sistema. Se recomienda proteger el enlace con contraseña o compartir solo una subcarpeta específica.')}
            </span>
          </div>
        )}

        <div className="px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[12px] font-mono text-[var(--text-secondary)] truncate" title={item.path}>
          {item.path}
        </div>

        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
            {t('Nombre visible')}
          </label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[14px] outline-none focus:border-[var(--primary)]"
          />
        </div>

        {item.is_dir && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('download')}
              className={`px-3 py-2 rounded-xl border text-[12.5px] font-medium transition-colors ${
                mode === 'download'
                  ? 'border-[var(--primary)] bg-[var(--bg-active)] text-[var(--primary)]'
                  : 'border-[var(--border-menu)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {t('Descargar / Ver')}
            </button>
            <button
              type="button"
              onClick={() => setMode('upload')}
              className={`px-3 py-2 rounded-xl border text-[12.5px] font-medium transition-colors ${
                mode === 'upload'
                  ? 'border-[var(--primary)] bg-[var(--bg-active)] text-[var(--primary)]'
                  : 'border-[var(--border-menu)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {t('Solo subida (Drop)')}
            </button>
          </div>
        )}

        {item.is_dir && mode === 'upload' && (
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
              {t('Límite máximo por archivo (MB)')}
            </label>
            <input
              type="number"
              min={1}
              max={50000}
              value={maxUploadMb}
              onChange={(e) => setMaxUploadMb(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[14px] outline-none focus:border-[var(--primary)]"
            />
          </div>
        )}

        <div>
          <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
            {t('Contraseña (opcional)')}
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t('Sin contraseña')}
            className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[14px] outline-none focus:border-[var(--primary)]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
              {t('Expiración')}
            </label>
            <select
              value={expiresHours}
              onChange={(e) => setExpiresHours(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13.5px] outline-none focus:border-[var(--primary)]"
            >
              <option value="1">{t('1 hora')}</option>
              <option value="24">{t('24 horas')}</option>
              <option value="168">{t('7 días')}</option>
              <option value="">{t('Nunca')}</option>
            </select>
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[var(--text-primary)] mb-1">
              {t('Límite descargas')}
            </label>
            <input
              type="number"
              min={1}
              value={maxDownloads}
              onChange={(e) => setMaxDownloads(e.target.value)}
              placeholder={t('Ilimitado')}
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13.5px] outline-none focus:border-[var(--primary)]"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-full text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            {t('Cancelar')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-60 text-white text-[13.5px] font-medium"
          >
            {saving ? t('Creando...') : t('Crear enlace')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};
