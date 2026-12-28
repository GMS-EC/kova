import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Check,
  ChevronDown,
  Database,
  Download,
  FileText,
  Film,
  Folder,
  HardDrive,
  Home,
  Image as ImageIcon,
  PieChart,
  PinOff,
  Plus,
  Server,
  Settings,
  Share2,
  Tag,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import { formatBytes } from '../../utils/format';

interface SidebarProps {
  onOpenAddLocation: () => void;
  onOpenSettings: () => void;
  onOpenSshTerminal?: () => void;
  onAnalyzeDiskUsage: (path: string) => void;
  onDropFilesToPath?: (destPath: string, paths: string[]) => void;
}

function renderBookmarkIcon(icon: string, label: string) {
  const key = (icon || label).toLowerCase();
  const cls = 'w-[18px] h-[18px] shrink-0 text-[var(--accent)]';
  if (key === 'home' || label.toLowerCase() === 'root') return <Home className={cls} strokeWidth={1.9} />;
  if (key === 'database' || label.toLowerCase() === 'data') return <Database className={cls} strokeWidth={1.9} />;
  if (key === 'file-text' || label.toLowerCase() === 'documents') return <FileText className={cls} strokeWidth={1.9} />;
  if (key === 'download' || label.toLowerCase() === 'downloads') return <Download className={cls} strokeWidth={1.9} />;
  if (key === 'image' || label.toLowerCase() === 'gallery') return <ImageIcon className={cls} strokeWidth={1.9} />;
  if (key === 'film' || label.toLowerCase() === 'media') return <Film className={cls} strokeWidth={1.9} />;
  return <Folder className={cls} strokeWidth={1.9} />;
}

export const Sidebar: React.FC<SidebarProps> = ({
  onOpenAddLocation,
  onOpenSettings,
  onOpenSshTerminal,
  onAnalyzeDiskUsage,
  onDropFilesToPath,
}) => {
  const {
    bookmarks,
    drives,
    locations,
    nodes,
    activeNodeId,
    currentPath,
    activeView,
    mobileSidebarOpen,
    authEnabled,
    user,
    systemInfo,
    setMobileSidebarOpen,
    setActiveNodeId,
    navigateTo,
    setActiveView,
    setSearchQuery,
    setSearchResults,
    refreshSidebar,
    addToast,
  } = useStore();
  const isAdmin = !authEnabled || user?.role === 'admin';
  const { t } = useI18n();

  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const [serverMenuOpen, setServerMenuOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> } | null>(null);
  const [sidebarTags, setSidebarTags] = useState<{ tag: string; color: string; count: number }[]>([]);
  const serverMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    api
      .listTags()
      .then((res) => {
        if (active) setSidebarTags(res.tags);
      })
      .catch(() => undefined);
    const onTagsChanged = () => {
      void api.listTags().then((res) => setSidebarTags(res.tags)).catch(() => undefined);
    };
    window.addEventListener('kova:tags-changed', onTagsChanged);
    return () => {
      active = false;
      window.removeEventListener('kova:tags-changed', onTagsChanged);
    };
  }, [activeNodeId]);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as unknown as { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!serverMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (serverMenuRef.current && !serverMenuRef.current.contains(e.target as Node)) {
        setServerMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setServerMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [serverMenuOpen]);

  const activeNode = nodes.find((n) => n.id === activeNodeId) || null;

  const handleDragOver = (e: React.DragEvent, path: string) => {
    if (e.dataTransfer.types.includes('application/x-archivos-paths')) {
      e.preventDefault();
      setDragOverPath(path);
    }
  };

  const handleDrop = (e: React.DragEvent, destPath: string) => {
    e.preventDefault();
    setDragOverPath(null);
    const raw = e.dataTransfer.getData('application/x-archivos-paths');
    if (raw && onDropFilesToPath) {
      try {
        const paths = JSON.parse(raw) as string[];
        if (paths.length) onDropFilesToPath(destPath, paths);
      } catch {
      }
    }
  };

  const handleRemoveBookmark = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    try {
      await api.deleteBookmark(id);
      await refreshSidebar();
      addToast('Acceso rápido eliminado', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo eliminar', 'error');
    }
  };

  const handleRemoveLocation = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    try {
      await api.deleteLocation(id);
      await refreshSidebar();
      addToast('Ubicación eliminada', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo eliminar', 'error');
    }
  };

  const content = (
    <aside className="flex flex-col w-60 h-full bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] select-none shrink-0">
      <div className="flex-1 overflow-y-auto px-3 pt-4 pb-3">
        <div className="flex items-center justify-between px-3 mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/favicon.svg" alt="Kova" className="w-7 h-7 shrink-0" />
            <span className="text-[16px] font-bold tracking-tight text-[var(--text-primary)] truncate">
              Kova
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            className="md:hidden p-1 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            aria-label={t('Cerrar menú')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {nodes.length > 0 && (
          <div className="mb-3 px-1 relative" ref={serverMenuRef}>
            <button
              type="button"
              aria-label={t('Cambiar servidor')}
              aria-expanded={serverMenuOpen}
              onClick={() => setServerMenuOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-menu)] text-[12.5px] font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Server className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                <span className="truncate">{activeNode ? activeNode.name : t('Servidor local')}</span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0 transition-transform ${
                  serverMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {serverMenuOpen && (
              <div className="absolute left-1 right-1 top-full mt-1.5 z-40 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-menu)] menu-shadow py-1 overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    setServerMenuOpen(false);
                    if (activeNodeId !== null) void setActiveNodeId(null);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                    activeNodeId === null
                      ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="truncate">{t('Servidor local')}</span>
                  {activeNodeId === null && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
                {nodes.map((n) => {
                  const isSelected = activeNodeId === n.id;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        setServerMenuOpen(false);
                        if (!isSelected) void setActiveNodeId(n.id);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <span className="truncate">{n.name}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between px-2.5 mb-1.5">
          <h2 className="text-[11.5px] font-semibold text-[var(--text-secondary)]">{t('Archivos')}</h2>
        </div>

        <nav className="space-y-0.5">
          {bookmarks.map((bm) => {
            const isActive = activeView === 'explorer' && currentPath === bm.path;
            const isDrop = dragOverPath === bm.path;
            return (
              <div
                key={bm.id}
                onClick={() => void navigateTo(bm.path)}
                onDragOver={(e) => handleDragOver(e, bm.path)}
                onDragLeave={() => setDragOverPath(null)}
                onDrop={(e) => handleDrop(e, bm.path)}
                className={`group flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors text-[13.5px] ${
                  isDrop
                    ? 'bg-[var(--bg-active)] ring-2 ring-[var(--accent)]'
                    : isActive
                    ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium'
                }`}
              >
                {renderBookmarkIcon(bm.icon, bm.label)}
                <span className="truncate flex-1">{bm.label}</span>
                {bm.is_system === 0 && (
                  <button
                    type="button"
                    onClick={(e) => void handleRemoveBookmark(e, bm.id)}
                    title="Desanclar"
                    aria-label={`Desanclar ${bm.label}`}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[var(--text-secondary)] hover:text-[var(--accent)]"
                  >
                    <PinOff className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </nav>

        <div className="mt-6">
          <div className="flex items-center justify-between px-2.5 mb-1.5">
            <h2 className="text-[11.5px] font-semibold text-[var(--text-secondary)]">{t('Ubicaciones')}</h2>
            <button
              type="button"
              onClick={onOpenAddLocation}
              title={t('Añadir ubicación')}
              className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1">
            {drives.map((drv) => {
              const isActive = activeView === 'explorer' && currentPath === drv.path;
              return (
                <button
                  key={drv.path}
                  type="button"
                  onClick={() => void navigateTo(drv.path)}
                  title={`${drv.path} — ${formatBytes(drv.used_bytes)} / ${formatBytes(drv.total_bytes)} (${drv.percent}%)`}
                  className={`group w-full text-left flex flex-col gap-1.5 px-2.5 py-1.5 rounded-lg transition-colors ${
                    isActive
                      ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium'
                  }`}
                >
                  <div className="flex items-center gap-2.5 text-[13px]">
                    <HardDrive className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} />
                    <span className="truncate flex-1">{drv.label}</span>
                    {drv.read_only && (
                      <span className="font-mono text-[9px] px-1 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 shrink-0">
                        RO
                      </span>
                    )}
                    <span
                      role="button"
                      tabIndex={0}
                      title={t('Analizar espacio')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onAnalyzeDiskUsage(drv.path);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.stopPropagation();
                          onAnalyzeDiskUsage(drv.path);
                        }
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[var(--text-secondary)] hover:text-[var(--accent)]"
                    >
                      <PieChart className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="flex items-center gap-2 pl-[26px]">
                    <div className="flex-1 h-[3px] rounded-full bg-[var(--border-subtle)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--accent)]/80"
                        style={{ width: `${Math.min(100, drv.percent)}%` }}
                      />
                    </div>
                    <span className="font-mono text-[9.5px] text-[var(--text-secondary)] tabular-nums">
                      {drv.fstype && drv.fstype !== 'unknown' ? `${drv.fstype} · ` : ''}
                      {Math.round(drv.percent)}%
                    </span>
                  </div>
                </button>
              );
            })}

            {locations.map((loc) => {
              const isActive = activeView === 'explorer' && currentPath === loc.path;
              return (
                <div
                  key={`loc-${loc.id}`}
                  onClick={() => loc.exists && void navigateTo(loc.path)}
                  title={loc.path}
                  className={`group flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors text-[13px] ${
                    !loc.exists
                      ? 'opacity-50 cursor-not-allowed'
                      : isActive
                      ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
                      : 'hover:bg-[var(--bg-hover)] font-medium'
                  }`}
                >
                  <HardDrive className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span className="truncate flex-1">{loc.label}</span>
                  {loc.exists && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAnalyzeDiskUsage(loc.path);
                      }}
                      title={t('Analizar espacio')}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[var(--text-secondary)] hover:text-[var(--accent)]"
                    >
                      <PieChart className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => void handleRemoveLocation(e, loc.id)}
                    title={t('Eliminar ubicación')}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[var(--text-secondary)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-auto px-3 pb-3 pt-2 border-t border-[var(--border-subtle)] space-y-0.5">
        <button
          type="button"
          onClick={() => setActiveView('monitor')}
          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13.5px] transition-colors ${
            activeView === 'monitor'
              ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
              : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium'
          }`}
        >
          <Activity className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          <span className="truncate">{t('Monitor')}</span>
        </button>

        {isAdmin && systemInfo?.docker_enabled && (
          <button
            type="button"
            onClick={() => setActiveView('docker')}
            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13.5px] transition-colors ${
              activeView === 'docker'
                ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
                : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium'
            }`}
          >
            <Box className="w-4 h-4 shrink-0" strokeWidth={1.8} />
            <span className="truncate">Docker</span>
          </button>
        )}

        {sidebarTags.length > 0 && (
          <div className="px-2 py-1.5 space-y-1">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              {t('Etiquetas')}
            </p>
            <div className="flex flex-wrap gap-1">
              {sidebarTags.slice(0, 8).map((tg) => (
                <button
                  key={tg.tag}
                  type="button"
                  onClick={() => {
                    void api.listTaggedFiles(tg.tag).then((res) => {
                      setActiveView('explorer');
                      setSearchQuery(`#${tg.tag}`);
                      setSearchResults(res.items);
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-white hover:opacity-90"
                  style={{ backgroundColor: tg.color }}
                >
                  <Tag className="w-2.5 h-2.5" />
                  {tg.tag}
                </button>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setActiveView('trash')}
          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13.5px] transition-colors ${
            activeView === 'trash'
              ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
              : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium'
          }`}
        >
          <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          <span className="truncate">{t('Papelera')}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('shares')}
          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13.5px] transition-colors ${
            activeView === 'shares'
              ? 'bg-[var(--bg-active)] text-[var(--text-active)] font-semibold'
              : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium'
          }`}
        >
          <Share2 className="w-4 h-4 shrink-0" strokeWidth={1.8} />
          <span className="truncate">{t('Compartido')}</span>
        </button>

        {isAdmin && onOpenSshTerminal && (
          <button
            type="button"
            onClick={onOpenSshTerminal}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium transition-colors"
          >
            <Terminal className="w-4 h-4 shrink-0 text-[var(--accent)]" strokeWidth={1.8} />
            <span className="truncate">{t('Terminal SSH')}</span>
          </button>
        )}

        {installPrompt && (
          <button
            type="button"
            onClick={() => {
              void installPrompt.prompt().then(() => setInstallPrompt(null));
            }}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12.5px] text-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors"
          >
            <Download className="w-[15px] h-[15px] shrink-0" strokeWidth={1.8} />
            <span className="truncate">{t('Instalar app')}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          <Settings className="w-[15px] h-[15px] shrink-0" strokeWidth={1.8} />
          <span className="truncate">{t('Ajustes')}</span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden md:block h-full">{content}</div>
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative z-10 h-[100dvh] w-[min(16rem,85vw)] shadow-xl">{content}</div>
        </div>
      )}
    </>
  );
};
