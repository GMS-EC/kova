import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, Menu, Search, Shield, ShieldCheck, SlidersHorizontal, Upload, X } from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { SearchFilters } from '../../types';
import { CreateUploadMenu } from './CreateUploadMenu';

interface HeaderProps {
  onNewFile: () => void;
  onNewFolder: () => void;
  onNewSymlink: () => void;
  onUploadFiles: () => void;
  onUploadFolder: () => void;
  onRemoteDownload: () => void;
  onOpenCommandPalette?: () => void;
  onToggleElevation?: () => void;
  onDropFilesToPath: (destPath: string, paths: string[]) => void;
}

export const Header: React.FC<HeaderProps> = ({
  onNewFile,
  onNewFolder,
  onNewSymlink,
  onUploadFiles,
  onUploadFolder,
  onRemoteDownload,
  onOpenCommandPalette,
  onToggleElevation,
  onDropFilesToPath,
}) => {
  const {
    breadcrumbs,
    currentPath,
    systemInfo,
    selectedPaths,
    searchQuery,
    user,
    elevationRequired,
    elevated,
    elevatedUntil,
    setAuthState,
    setSearchQuery,
    setSearchResults,
    setMobileSidebarOpen,
    navigateTo,
    refreshDir,
    clearSelection,
    addToast,
  } = useStore();
  const [remainingMin, setRemainingMin] = useState<number>(0);

  useEffect(() => {
    if (!elevated || !elevatedUntil) {
      setRemainingMin(0);
      return;
    }
    const update = () => {
      const diff = elevatedUntil - Math.floor(Date.now() / 1000);
      if (diff <= 0) {
        setRemainingMin(0);
        setAuthState({ elevated: false, elevatedUntil: null });
      } else {
        setRemainingMin(Math.ceil(diff / 60));
      }
    };
    update();
    const id = window.setInterval(update, 15000);
    return () => window.clearInterval(id);
  }, [elevated, elevatedUntil, setAuthState]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterExt, setFilterExt] = useState('');
  const [filterMinKb, setFilterMinKb] = useState('');
  const [filterContent, setFilterContent] = useState(false);
  const [dragOverCrumb, setDragOverCrumb] = useState<string | null>(null);
  const { t } = useI18n();
  const pathInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onFocusSearch = () => {
      setSearchOpen(true);
      window.setTimeout(() => searchInputRef.current?.focus(), 30);
    };
    window.addEventListener('archivos:focus-search', onFocusSearch);
    return () => window.removeEventListener('archivos:focus-search', onFocusSearch);
  }, []);

  useEffect(() => {
    if (editingPath) {
      setPathDraft(currentPath);
      window.setTimeout(() => pathInputRef.current?.select(), 10);
    }
  }, [editingPath, currentPath]);

  const handlePathSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditingPath(false);
    const trimmed = pathDraft.trim();
    if (trimmed && trimmed !== currentPath) {
      await navigateTo(trimmed);
    }
  };

  const runSearch = async (value: string, overrideFilters?: SearchFilters) => {
    if (!value.trim()) {
      setSearchResults(null);
      return;
    }
    const minKbNum = Number(filterMinKb);
    const filters: SearchFilters = overrideFilters ?? {
      ext: filterExt.trim() || undefined,
      minSize: Number.isFinite(minKbNum) && minKbNum > 0 ? Math.round(minKbNum * 1024) : null,
      contentSearch: filterContent,
    };
    try {
      const res = await api.search(currentPath, value.trim(), filters);
      setSearchResults(res.items);
    } catch {
    }
  };

  const handleSearchChange = async (value: string) => {
    setSearchQuery(value);
    await runSearch(value);
  };

  return (
    <header className="sticky top-0 z-20 h-14 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 sm:gap-4 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)]">
      <div className={`flex items-center gap-1.5 sm:gap-2 min-w-0 ${searchOpen ? 'hidden sm:flex sm:flex-1' : 'flex-1'}`}>
        <button
          type="button"
          onClick={() => setMobileSidebarOpen(true)}
          className="md:hidden p-1.5 rounded-lg text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          aria-label={t('Abrir menú')}
        >
          <Menu className="w-5 h-5" />
        </button>

        {editingPath ? (
          <form onSubmit={handlePathSubmit} className="flex-1 max-w-xl">
            <input
              ref={pathInputRef}
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              onBlur={() => setEditingPath(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditingPath(false);
              }}
              className="w-full px-3 py-1.5 text-[13.5px] rounded-xl border border-[var(--primary)] bg-[var(--bg-elevated)] text-[var(--text-primary)] outline-none"
              placeholder="/ruta/del/servidor"
            />
          </form>
        ) : (
          <nav
            className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto no-scrollbar py-1"
            onDoubleClick={() => setEditingPath(true)}
            title={t('Doble clic para editar la ruta')}
          >
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              const isDragOver = dragOverCrumb === crumb.path;
              return (
                <React.Fragment key={crumb.path}>
                  {idx > 0 && (
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0 opacity-70" />
                  )}
                  <button
                    type="button"
                    onClick={() => void navigateTo(crumb.path)}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('application/x-archivos-paths')) {
                        e.preventDefault();
                        setDragOverCrumb(crumb.path);
                      }
                    }}
                    onDragLeave={() => setDragOverCrumb(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverCrumb(null);
                      const raw = e.dataTransfer.getData('application/x-archivos-paths');
                      if (raw) {
                        try {
                          const paths = JSON.parse(raw) as string[];
                          if (paths.length) onDropFilesToPath(crumb.path, paths);
                        } catch {
                        }
                      }
                    }}
                    className={`px-2 py-1 rounded-lg text-[14px] whitespace-nowrap transition-colors ${
                      isDragOver
                        ? 'bg-[var(--bg-active)] ring-2 ring-[var(--primary)] text-[var(--primary)]'
                        : isLast
                        ? 'font-bold text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        )}
      </div>

      <div className={`flex items-center gap-2 sm:gap-2.5 ${searchOpen ? 'flex-1 sm:flex-none justify-end' : 'shrink-0'}`}>
        {searchOpen ? (
          <div className="relative flex items-center gap-1 flex-1 sm:flex-none">
            <div className="relative flex items-center flex-1 sm:flex-none">
              <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => void handleSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchOpen(false);
                    setFiltersOpen(false);
                    setSearchQuery('');
                    setSearchResults(null);
                  }
                }}
                placeholder={t('Buscar archivos...')}
                className="w-full sm:w-52 pl-8 pr-7 py-1.5 rounded-lg text-[13px] bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults(null);
                  }}
                  className="absolute right-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFiltersOpen((prev) => !prev)}
              title={t('Filtros avanzados')}
              className={`p-1.5 rounded-lg transition-colors ${
                filtersOpen || filterExt || filterMinKb || filterContent
                  ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            {filtersOpen && (
              <div className="absolute right-0 top-full mt-2 z-40 w-[min(17rem,calc(100vw-1.5rem))] p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-menu)] menu-shadow space-y-2.5 text-[12.5px]">
                <div>
                  <label className="block text-[11.5px] text-[var(--text-secondary)] mb-1">{t('Extensión (ej. pdf, log)')}</label>
                  <input
                    value={filterExt}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFilterExt(val);
                      const minKbNum = Number(filterMinKb);
                      void runSearch(searchQuery, {
                        ext: val.trim() || undefined,
                        minSize: Number.isFinite(minKbNum) && minKbNum > 0 ? Math.round(minKbNum * 1024) : null,
                        contentSearch: filterContent,
                      });
                    }}
                    placeholder="txt"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] text-[var(--text-secondary)] mb-1">{t('Tamaño mínimo (KB)')}</label>
                  <input
                    type="number"
                    min={0}
                    value={filterMinKb}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFilterMinKb(val);
                      const minKbNum = Number(val);
                      void runSearch(searchQuery, {
                        ext: filterExt.trim() || undefined,
                        minSize: Number.isFinite(minKbNum) && minKbNum > 0 ? Math.round(minKbNum * 1024) : null,
                        contentSearch: filterContent,
                      });
                    }}
                    placeholder="0"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[var(--text-primary)] outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={filterContent}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFilterContent(checked);
                      const minKbNum = Number(filterMinKb);
                      void runSearch(searchQuery, {
                        ext: filterExt.trim() || undefined,
                        minSize: Number.isFinite(minKbNum) && minKbNum > 0 ? Math.round(minKbNum * 1024) : null,
                        contentSearch: checked,
                      });
                    }}
                    className="accent-[var(--primary)]"
                  />
                  <span>{t('Buscar dentro de archivos')}</span>
                </label>
                <div className="pt-1.5 border-t border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => {
                      void api
                        .reindexSearch(currentPath)
                        .then(() => addToast('Indexación FTS5 iniciada en segundo plano', 'info'))
                        .catch((err) =>
                          addToast(err instanceof Error ? err.message : 'No se pudo reindexar', 'error')
                        );
                    }}
                    className="w-full py-1.5 rounded-lg bg-[var(--bg-active)] text-[var(--accent)] font-medium text-[11.5px] hover:opacity-90"
                  >
                    {t('Reindexar búsqueda (FTS5)')}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setSearchOpen(true);
              window.setTimeout(() => searchInputRef.current?.focus(), 30);
            }}
            title={t('Buscar (Ctrl+F)')}
            className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden lg:inline text-[12px]">{t('Buscar')}</span>
            <kbd className="hidden lg:inline-block font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              Ctrl F
            </kbd>
          </button>
        )}

        {onToggleElevation && elevationRequired && user?.role === 'admin' && (
          <button
            type="button"
            onClick={onToggleElevation}
            title={
              elevated
                ? t('Modo elevado activo ({min} min restantes). Haz clic para desactivar', { min: remainingMin })
                : t('Activar modo elevado (root)')
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-medium transition-colors cursor-pointer ${
              elevated
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {elevated ? <ShieldCheck className="w-3.5 h-3.5" /> : <Shield className="w-3.5 h-3.5" />}
            {elevated && <span className="hidden sm:inline font-mono text-[11px]">root · {remainingMin}m</span>}
          </button>
        )}

        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            title={t('Paleta de comandos (Ctrl+K)')}
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <kbd className="font-mono text-[10px]">Ctrl K</kbd>
          </button>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] active:scale-[0.98] text-white text-[13px] font-medium transition-all cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" strokeWidth={2.2} />
            <span className="hidden sm:inline">{t('Subir o crear')}</span>
          </button>

          <CreateUploadMenu
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            onNewFile={onNewFile}
            onNewFolder={onNewFolder}
            onNewSymlink={onNewSymlink}
            onUploadFiles={onUploadFiles}
            onUploadFolder={onUploadFolder}
            onRemoteDownload={onRemoteDownload}
            onRefresh={() => {
              void refreshDir();
              addToast('Carpeta actualizada', 'info');
            }}
          />
        </div>
      </div>
    </header>
  );
};
