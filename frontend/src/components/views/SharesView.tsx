import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  Folder,
  Info,
  Link2,
  Menu,
  QrCode,
  RefreshCw,
  Server,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { ShareRecord, SmbShareRecord } from '../../types';
import { copyToClipboard } from '../../utils/compat';
import { ModalShell } from '../modals/ModalShell';

export const SharesView: React.FC = () => {
  const { t } = useI18n();
  const { setActiveView, setMobileSidebarOpen, addToast, systemInfo, activeNodeId } = useStore();
  const prevRootRef = useRef<string>(systemInfo?.root_dir || '');
  const [tab, setTab] = useState<'all' | 'smb'>('all');
  const [shares, setShares] = useState<ShareRecord[]>([]);
  const [smbShares, setSmbShares] = useState<SmbShareRecord[]>([]);
  const [smbdAvailable, setSmbdAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [qrShare, setQrShare] = useState<ShareRecord | null>(null);
  const qrContainerRef = useRef<HTMLDivElement>(null);

  const [smbName, setSmbName] = useState('');
  const [smbPath, setSmbPath] = useState(systemInfo?.root_dir || '');
  const [smbReadOnly, setSmbReadOnly] = useState(false);
  const [smbGuestOk, setSmbGuestOk] = useState(true);
  const [smbResult, setSmbResult] = useState<{
    smb_conf: string;
    setup_command: string;
    windows_url: string;
    unix_url: string;
    auto_applied?: boolean;
    smb_conf_path?: string | null;
    reloaded?: boolean;
    guest_ok?: boolean;
  } | null>(null);

  const renderQrPngBlob = async (): Promise<Blob | null> => {
    const svg = qrContainerRef.current?.querySelector('svg');
    if (!svg) return null;
    const xml = new XMLSerializer().serializeToString(svg);
    const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    try {
      const img = new Image();
      img.src = url;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('No se pudo renderizar el QR'));
      });
      const pad = 24;
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size + pad * 2;
      canvas.height = size + pad * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, pad, pad, size, size);
      return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const triggerQrDownload = (blob: Blob, name: string) => {
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `kova-qr-${name.replace(/[^A-Za-z0-9._-]/g, '_')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  };

  const handleCopyQr = async () => {
    if (!qrShare) return;
    const blob = await renderQrPngBlob();
    if (!blob) return;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        addToast(t('Código QR copiado como imagen'), 'success');
        return;
      }
    } catch {
    }
    triggerQrDownload(blob, qrShare.name);
    addToast(t('No se pudo copiar la imagen; se descargó el QR'), 'info');
  };

  const handleDownloadQr = async () => {
    if (!qrShare) return;
    const blob = await renderQrPngBlob();
    if (!blob) return;
    triggerQrDownload(blob, qrShare.name);
    addToast(t('QR descargado'), 'success');
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [sRes, smbRes] = await Promise.all([api.listShares(), api.smbStatus()]);
      setShares(sRes.shares);
      setSmbShares(smbRes.smb_shares);
      setSmbdAvailable(smbRes.smbd_available);
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error al cargar comparticiones'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [activeNodeId]);

  useEffect(() => {
    const nextRoot = systemInfo?.root_dir || '';
    if (nextRoot && (!smbPath || smbPath === prevRootRef.current)) {
      setSmbPath(nextRoot);
    }
    prevRootRef.current = nextRoot;
  }, [systemInfo?.root_dir]);

  const handleDeleteShare = async (id: number) => {
    try {
      await api.deleteShare(id);
      await loadData();
      addToast(t('Enlace revocado'), 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo revocar'), 'error');
    }
  };

  const handleDeleteSmbShare = async (id: number) => {
    try {
      await api.deleteSmbShare(id);
      await loadData();
      addToast(t('Recurso Samba eliminado del registro'), 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo eliminar'), 'error');
    }
  };

  const handleGenerateSmb = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.smbGenerate(smbName.trim(), smbPath.trim(), smbReadOnly, smbGuestOk);
      setSmbResult(res);
      await loadData();
      addToast(t('Configuración Samba generada'), 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error al generar configuración Samba'), 'error');
    }
  };

  const copyText = async (txt: string, msg?: string) => {
    const ok = await copyToClipboard(txt);
    addToast(ok ? msg ?? t('Copiado') : t('No se pudo copiar'), ok ? 'success' : 'error');
  };

  const totalShared = shares.length + smbShares.length;

  return (
    <div className="flex-1 h-full flex flex-col bg-[var(--bg-canvas)] overflow-hidden">
      <header className="h-14 px-4 md:px-6 flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="md:hidden p-1.5 rounded-lg text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            aria-label={t('Abrir menú')}
          >
            <Menu className="w-5 h-5" />
          </button>
          <Share2 className="w-5 h-5 text-[var(--accent)] shrink-0" />
          <h1 className="text-[16px] font-bold text-[var(--text-primary)] truncate">
            {t('Compartido')}
          </h1>
          <span className="text-[12.5px] text-[var(--text-secondary)] hidden sm:inline">
            {t('· {n} elemento(s)', { n: totalShared })}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadData()}
            title={t('Actualizar')}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setActiveView('explorer')}
            title={t('Volver a Archivos')}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4 pb-10">
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] mb-5">
          <button
            type="button"
            onClick={() => setTab('all')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-medium border-b-2 transition-colors ${
              tab === 'all'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Link2 className="w-4 h-4" />
            {t('Todo lo compartido ({n})', { n: totalShared })}
          </button>
          <button
            type="button"
            onClick={() => setTab('smb')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-medium border-b-2 transition-colors ${
              tab === 'smb'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Server className="w-4 h-4" />
            {t('Asistente Samba (SMB)')}
          </button>
        </div>

        {tab === 'all' && (
          <div className="space-y-4 max-w-5xl">
            <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-secondary)]">
              <Info className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <span>
                {t('Para compartir un archivo o carpeta, haz')}{' '}
                <strong className="text-[var(--text-primary)]">{t('clic derecho → Compartir enlace')}</strong>{' '}
                {t('directamente desde el explorador de archivos.')}
              </span>
            </div>

            {loading ? (
              <div className="py-12 text-center text-[13.5px] text-[var(--text-secondary)]">
                {t('Cargando elementos compartidos...')}
              </div>
            ) : totalShared === 0 ? (
              <div className="py-14 flex flex-col items-center justify-center text-center gap-2 text-[var(--text-secondary)]">
                <Share2 className="w-10 h-10 opacity-30" />
                <p className="text-[14.5px] font-medium text-[var(--text-primary)]">
                  {t('Aún no has compartido nada')}
                </p>
                <p className="text-[13px] max-w-md">
                  {t('Usa clic derecho sobre cualquier archivo o carpeta y elige')}{' '}
                  <strong>{t('Compartir enlace')}</strong>{' '}
                  {t('para verlo aquí con su enlace listo para copiar.')}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {shares.map((sh) => {
                  const url = `${window.location.origin}/s/${sh.token}`;
                  return (
                    <div
                      key={`http-${sh.id}`}
                      className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center gap-3 justify-between"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          {sh.is_dir ? (
                            <Folder className="w-4 h-4 text-[var(--accent)] shrink-0" />
                          ) : (
                            <FileIcon className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                          )}
                          <span className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                            {sh.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300">
                            HTTP
                          </span>
                          {sh.node_name && (
                            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              {sh.node_name}
                            </span>
                          )}
                          {sh.mode === 'upload' && (
                            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              {t('Solo subida')}
                            </span>
                          )}
                          {sh.has_password && (
                            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[var(--bg-active)] text-[var(--primary)]">
                              {t('Protegido')}
                            </span>
                          )}
                          <span className="text-[11.5px] text-[var(--text-secondary)] tabular-nums">
                            {sh.download_count}
                            {sh.max_downloads ? ` / ${sh.max_downloads}` : ''}{' '}
                            {sh.mode === 'upload' ? t('subidas') : t('descargas')}
                          </span>
                        </div>

                        <p className="text-[11.5px] font-mono text-[var(--text-secondary)] truncate" title={sh.path}>
                          {sh.path}
                        </p>

                        <div className="flex items-center gap-2 max-w-full">
                          <code className="px-2.5 py-1 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[12px] font-mono text-[var(--accent)] truncate">
                            {url}
                          </code>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void copyText(url, t('Enlace copiado'))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-active)] text-[var(--text-active)] text-[12px] font-medium hover:opacity-90"
                          title={t('Copiar enlace')}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {t('Copiar')}
                        </button>
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="p-2 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--primary)]"
                          title={t('Abrir enlace')}
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                        <button
                          type="button"
                          onClick={() => setQrShare(sh)}
                          className="p-2 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--primary)]"
                          title={t('Ver código QR')}
                        >
                          <QrCode className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteShare(sh.id)}
                          className="p-2 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500"
                          title={t('Revocar enlace')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {smbShares.map((smb) => {
                  const unixUrl = smb.unix_url || `smb://servidor/${smb.name}`;
                  const winUrl = smb.windows_url || `\\\\servidor\\${smb.name}`;
                  return (
                    <div
                      key={`smb-${smb.id}`}
                      className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center gap-3 justify-between"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Server className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                            {smb.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                            SMB
                          </span>
                          <span className="text-[11.5px] text-[var(--text-secondary)]">
                            {smb.read_only ? t('Solo lectura') : t('Lectura y escritura')}
                          </span>
                        </div>

                        <p className="text-[11.5px] font-mono text-[var(--text-secondary)] truncate" title={smb.path}>
                          {smb.path}
                        </p>

                        <div className="flex flex-wrap items-center gap-2">
                          <code className="px-2.5 py-1 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[12px] font-mono text-[var(--text-primary)] truncate">
                            {unixUrl}
                          </code>
                          <code className="px-2.5 py-1 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[12px] font-mono text-[var(--text-secondary)] truncate">
                            {winUrl}
                          </code>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void copyText(unixUrl, t('Enlace SMB copiado'))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-hover)] text-[var(--text-primary)] text-[12px] font-medium hover:opacity-90"
                          title={t('Copiar ruta Linux/macOS')}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          SMB
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyText(winUrl, t('Ruta Windows copiada'))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-hover)] text-[var(--text-primary)] text-[12px] font-medium hover:opacity-90"
                          title={t('Copiar ruta Windows')}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Win
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSmbShare(smb.id)}
                          className="p-2 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500"
                          title={t('Eliminar registro SMB')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'smb' && (
          <div className="space-y-6 max-w-3xl">
            <div className="p-4 rounded-2xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-secondary)]">
              {smbdAvailable ? (
                <p className="text-emerald-600 font-medium">
                  {t('Servicio smbd detectado en este entorno.')}
                </p>
              ) : (
                <p>
                  {t('El contenedor no ejecuta')} <code className="font-mono">smbd</code>{' '}
                  {t('directamente. Usa este asistente para generar el bloque exacto de')}{' '}
                  <code className="font-mono">smb.conf</code>{' '}
                  {t('y el comando para pegarlo en tu servidor Linux host.')}
                </p>
              )}
            </div>

            <form onSubmit={handleGenerateSmb} className="space-y-3 p-5 rounded-2xl border border-[var(--border-subtle)]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    {t('Nombre del recurso compartido')}
                  </label>
                  <input
                    required
                    value={smbName}
                    onChange={(e) => setSmbName(e.target.value)}
                    placeholder="Media"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13.5px] outline-none focus:border-[var(--primary)]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    {t('Carpeta del servidor')}
                  </label>
                  <input
                    required
                    value={smbPath}
                    onChange={(e) => setSmbPath(e.target.value)}
                    placeholder="/host/srv/media"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[13px] font-mono outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smbReadOnly}
                      onChange={(e) => setSmbReadOnly(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    {t('Solo lectura')}
                  </label>
                  <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smbGuestOk}
                      onChange={(e) => setSmbGuestOk(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    {t('Acceso sin contraseña (invitado)')}
                  </label>
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] active:scale-[0.98] text-white text-[13px] font-medium transition-all"
                >
                  {t('Generar configuración')}
                </button>
              </div>
            </form>

            <div className="p-3.5 rounded-2xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--text-secondary)] space-y-1">
              <p className="font-semibold text-[var(--text-primary)]">
                {t('¿Con qué usuario y contraseña se entra por Samba?')}
              </p>
              <p className="leading-relaxed">
                {t('Samba no utiliza la contraseña web de Kova. Con acceso de invitado entras sin contraseña; si lo desactivas, usa un usuario de Linux/Samba (créalo en el host con sudo smbpasswd -a usuario).')}
              </p>
            </div>

            {smbResult && (
              <div className="space-y-4 p-5 rounded-2xl bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[13px]">
                {smbResult.auto_applied && smbResult.smb_conf_path && (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/60 text-[12.5px] text-emerald-800 dark:text-emerald-200">
                    <p className="font-medium">
                      {t('Configuración guardada automáticamente en {path}', { path: smbResult.smb_conf_path })}
                    </p>
                    <p className="text-[12px] opacity-90">
                      {smbResult.reloaded
                        ? t('Servicio Samba recargado automáticamente.')
                        : t('Recarga Samba en el host para aplicar los cambios.')}
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[var(--text-secondary)]">Windows</p>
                      <p className="font-mono text-[12.5px] truncate">{smbResult.windows_url}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText(smbResult.windows_url)}
                      className="p-1.5 rounded hover:bg-[var(--bg-hover)]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[var(--text-secondary)]">Linux / macOS</p>
                      <p className="font-mono text-[12.5px] truncate">{smbResult.unix_url}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText(smbResult.unix_url)}
                      className="p-1.5 rounded hover:bg-[var(--bg-hover)]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-medium text-[var(--text-primary)]">{t('Bloque smb.conf')}</span>
                    <button
                      type="button"
                      onClick={() => void copyText(smbResult.smb_conf, t('smb.conf copiado'))}
                      className="text-[12px] text-[var(--primary)] hover:underline"
                    >
                      {t('Copiar')}
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 font-mono text-[12px] overflow-x-auto">
                    {smbResult.smb_conf}
                  </pre>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-medium text-[var(--text-primary)]">{t('Comando para el servidor host')}</span>
                    <button
                      type="button"
                      onClick={() => void copyText(smbResult.setup_command, t('Comando copiado'))}
                      className="text-[12px] text-[var(--primary)] hover:underline"
                    >
                      {t('Copiar')}
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 font-mono text-[12px] overflow-x-auto">
                    {smbResult.setup_command}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {qrShare && (
        <ModalShell title={qrShare.name} onClose={() => setQrShare(null)} maxWidth="max-w-xs">
          <div className="flex flex-col items-center gap-4">
            <div ref={qrContainerRef} className="p-4 bg-white rounded-2xl border border-slate-100">
              <QRCodeSVG value={`${window.location.origin}/s/${qrShare.token}`} size={180} />
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 w-full">
              <button
                type="button"
                onClick={() => void handleCopyQr()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-[12.5px] font-medium"
              >
                <Copy className="w-3.5 h-3.5" />
                {t('Copiar QR')}
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadQr()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-[12.5px] font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                {t('Descargar QR')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void copyText(`${window.location.origin}/s/${qrShare.token}`, t('Enlace copiado'))}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[13px] font-medium"
            >
              <Copy className="w-3.5 h-3.5" />
              {t('Copiar enlace')}
            </button>
          </div>
        </ModalShell>
      )}
    </div>
  );
};
