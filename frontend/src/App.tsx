import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Upload, X } from 'lucide-react';
import { api, setElevationHandler, setUnauthorizedHandler, wsUrl, wsUrlWithNode } from './api/client';
import { ContextMenu, type ContextMenuState } from './components/explorer/ContextMenu';
import { FileGrid } from './components/explorer/FileGrid';
import { FileList } from './components/explorer/FileList';
import { Header } from './components/explorer/Header';
import { Toolbar } from './components/explorer/Toolbar';
import { TransferWidget } from './components/explorer/TransferWidget';
import { Sidebar } from './components/layout/Sidebar';
import { AddLocationModal } from './components/modals/AddLocationModal';
import { ConfirmModal } from './components/modals/ConfirmModal';
import { CreateShareModal } from './components/modals/CreateShareModal';
import { CreateSymlinkModal } from './components/modals/CreateSymlinkModal';
import { ElevateModal } from './components/modals/ElevateModal';
import { InputModal } from './components/modals/InputModal';
import { MoveCopyTreeModal } from './components/modals/MoveCopyTreeModal';
import { PropertiesChmodModal } from './components/modals/PropertiesChmodModal';
import { TagFileModal } from './components/modals/TagFileModal';
import { AudioMiniPlayer } from './components/viewers/AudioMiniPlayer';
import { AuthScreen } from './components/views/AuthScreen';
import { ErrorPage } from './components/views/ErrorPage';
import { PublicSharePage } from './components/views/PublicSharePage';
import { useI18n } from './i18n';
import { useStore } from './store/useStore';
import type { FileItem } from './types';
import { copyToClipboard, generateUUID } from './utils/compat';
import { isAudioFile, isImageFile, isOfficeFile, isPdfFile, isVideoFile } from './utils/format';
import { extractDroppedEntries, type DroppedFileEntry } from './utils/upload';

const CodeEditorModal = lazy(() =>
  import('./components/viewers/CodeEditorModal').then((m) => ({ default: m.CodeEditorModal }))
);
const ImageViewer = lazy(() =>
  import('./components/viewers/ImageViewer').then((m) => ({ default: m.ImageViewer }))
);
const MediaPlayer = lazy(() =>
  import('./components/viewers/MediaPlayer').then((m) => ({ default: m.MediaPlayer }))
);
const PdfViewer = lazy(() =>
  import('./components/viewers/PdfViewer').then((m) => ({ default: m.PdfViewer }))
);
const DocumentPreviewModal = lazy(() =>
  import('./components/viewers/DocumentPreviewModal').then((m) => ({ default: m.DocumentPreviewModal }))
);
const SharesView = lazy(() =>
  import('./components/views/SharesView').then((m) => ({ default: m.SharesView }))
);
const TrashView = lazy(() =>
  import('./components/views/TrashView').then((m) => ({ default: m.TrashView }))
);
const DiskUsageView = lazy(() =>
  import('./components/views/DiskUsageView').then((m) => ({ default: m.DiskUsageView }))
);
const DuplicatesView = lazy(() =>
  import('./components/views/DuplicatesView').then((m) => ({ default: m.DuplicatesView }))
);
const MonitorView = lazy(() =>
  import('./components/views/MonitorView').then((m) => ({ default: m.MonitorView }))
);
const SettingsModal = lazy(() =>
  import('./components/modals/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const ArchiveBrowserModal = lazy(() =>
  import('./components/modals/ArchiveBrowserModal').then((m) => ({ default: m.ArchiveBrowserModal }))
);
const LogViewerModal = lazy(() =>
  import('./components/modals/LogViewerModal').then((m) => ({ default: m.LogViewerModal }))
);
const RemoteDownloadModal = lazy(() =>
  import('./components/modals/RemoteDownloadModal').then((m) => ({ default: m.RemoteDownloadModal }))
);
const TerminalModal = lazy(() =>
  import('./components/modals/TerminalModal').then((m) => ({ default: m.TerminalModal }))
);
const BatchRenameModal = lazy(() =>
  import('./components/modals/BatchRenameModal').then((m) => ({ default: m.BatchRenameModal }))
);
const CommandPaletteModal = lazy(() =>
  import('./components/modals/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal }))
);
const SplitPanePanel = lazy(() =>
  import('./components/explorer/SplitPanePanel').then((m) => ({ default: m.SplitPanePanel }))
);
const DiffViewerModal = lazy(() =>
  import('./components/viewers/DiffViewerModal').then((m) => ({ default: m.DiffViewerModal }))
);

export function App() {
  const pathname = window.location.pathname;
  const shareMatch = pathname.match(/^\/s\/([^/]+)/);
  if (shareMatch) {
    return <PublicSharePage token={decodeURIComponent(shareMatch[1])} />;
  }

  if (pathname !== '/' && pathname !== '/index.html') {
    return <ErrorPage variant="page_not_found" statusCode={404} path={pathname} />;
  }

  return <MainApp />;
}

function MainApp() {
  const { t } = useI18n();
  const {
    authLoading,
    authEnabled,
    setupRequired,
    authenticated,
    elevated,
    activeView,
    currentPath,
    breadcrumbs,
    items,
    loadingItems,
    selectedPaths,
    clipboard,
    searchResults,
    viewMode,
    bookmarks,
    systemInfo,
    activeNodeId,
    toasts,
    setAuthState,
    setActiveView,
    setAudioQueue,
    loadBootstrap,
    navigateTo,
    refreshDir,
    refreshSidebar,
    selectAll,
    clearSelection,
    setClipboard,
    upsertTransfer,
    bumpTransferRefreshTick,
    addToast,
    dismissToast,
  } = useStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [draggingExternal, setDraggingExternal] = useState(false);

  const [showAddLocation, setShowAddLocation] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showCreateSymlink, setShowCreateSymlink] = useState(false);
  const [showRemoteDownload, setShowRemoteDownload] = useState(false);
  const [showBatchRename, setShowBatchRename] = useState(false);
  const [diffItems, setDiffItems] = useState<[FileItem, FileItem] | null>(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const [archiveItem, setArchiveItem] = useState<FileItem | null>(null);
  const [logItem, setLogItem] = useState<FileItem | null>(null);
  const [terminalState, setTerminalState] = useState<{
    cwd?: string;
    host?: string;
    port?: number;
    username?: string;
  } | null>(null);
  const [diskUsagePath, setDiskUsagePath] = useState<string>('');
  const [duplicatesPath, setDuplicatesPath] = useState<string>('');
  const [inputModal, setInputModal] = useState<
    | null
    | { kind: 'new-file' }
    | { kind: 'new-folder' }
    | { kind: 'rename'; item: FileItem }
    | { kind: 'compress'; paths: string[]; defaultName: string }
  >(null);
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [moveCopyModal, setMoveCopyModal] = useState<{ mode: 'move' | 'copy'; paths: string[] } | null>(null);
  const [propertiesItem, setPropertiesItem] = useState<FileItem | null>(null);
  const [tagItem, setTagItem] = useState<FileItem | null>(null);
  const [shareItem, setShareItem] = useState<FileItem | null>(null);

  const [editorItem, setEditorItem] = useState<FileItem | null>(null);
  const [imageViewerPath, setImageViewerPath] = useState<string | null>(null);
  const [mediaViewer, setMediaViewer] = useState<{ item: FileItem; kind: 'video' | 'audio' } | null>(null);
  const [pdfItem, setPdfItem] = useState<FileItem | null>(null);
  const [docPreviewItem, setDocPreviewItem] = useState<FileItem | null>(null);

  const displayedItems = searchResults ?? items;
  const imageItems = useMemo(
    () => displayedItems.filter((i) => !i.is_dir && isImageFile(i.name)),
    [displayedItems]
  );
  const videoItems = useMemo(
    () => displayedItems.filter((i) => !i.is_dir && isVideoFile(i.name)),
    [displayedItems]
  );

  const checkAuth = async () => {
    try {
      const st = await api.authStatus();
      const willBoot = !st.auth_enabled || st.authenticated;
      const elevationFields = {
        elevationRequired: Boolean(st.elevation_required),
        elevated: Boolean(st.elevated),
        elevatedUntil: st.elevated_until ?? null,
        elevationTtlMinutes: st.elevation_ttl_minutes ?? 15,
      };
      if (willBoot) {
        setAuthState({
          authEnabled: st.auth_enabled,
          setupRequired: st.setup_required,
          authenticated: st.authenticated,
          user: st.user,
          ...elevationFields,
        });
        await loadBootstrap();
        setAuthState({ authLoading: false });
      } else {
        setAuthState({
          authLoading: false,
          authEnabled: st.auth_enabled,
          setupRequired: st.setup_required,
          authenticated: st.authenticated,
          user: st.user,
          ...elevationFields,
        });
      }
    } catch {
      setAuthState({ authLoading: false });
      addToast(t('No se pudo conectar con el servidor'), 'error');
    }
  };

  const [showElevateModal, setShowElevateModal] = useState(false);
  const elevationResolverRef = useRef<((ok: boolean) => void) | null>(null);

  const requestElevation = () =>
    new Promise<boolean>((resolve) => {
      if (elevationResolverRef.current) {
        elevationResolverRef.current(false);
      }
      elevationResolverRef.current = resolve;
      setShowElevateModal(true);
    });

  const handleToggleElevation = async () => {
    if (elevated) {
      try {
        await api.revokeElevation();
        setAuthState({ elevated: false, elevatedUntil: null });
        addToast(t('Modo elevado desactivado'), 'info');
      } catch (err) {
        addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error');
      }
    } else {
      await requestElevation();
    }
  };

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthState({ authenticated: false, user: null, elevated: false, elevatedUntil: null });
    });
    setElevationHandler(() => requestElevation());
    void checkAuth();
    return () => setElevationHandler(null);
  }, []);

  useEffect(() => {
    if (!authenticated && authEnabled) return;
    let closed = false;
    const sockets: WebSocket[] = [];
    const timers: number[] = [];

    const openTasksSocket = (url: string, nodeId: number | null) => {
      let retryDelay = 1000;
      let timer: number | undefined;
      let ws: WebSocket | null = null;

      const handleTask = (t: {
        id: string;
        type: string;
        label: string;
        progress: number;
        processed_bytes: number;
        total_bytes: number;
        status: 'running' | 'completed' | 'error' | 'cancelled';
        error?: string | null;
      }, isSnapshot: boolean) => {
        if (isSnapshot && t.status !== 'running') return;
        upsertTransfer({
          id: t.id,
          type: t.type as import('./types').TransferItem['type'],
          label: t.label,
          progress: t.progress,
          processedBytes: t.processed_bytes,
          totalBytes: t.total_bytes,
          status: t.status,
          error: t.error,
          nodeId,
        });
        if (!isSnapshot && t.status === 'completed') {
          if (nodeId === null && t.type === 'node_transfer') {
            bumpTransferRefreshTick();
            void refreshDir();
          } else if (nodeId === activeNodeId) {
            void refreshDir();
          }
        }
      };

      const connect = () => {
        if (closed) return;
        ws = new WebSocket(url);
        sockets.push(ws);
        ws.onopen = () => {
          retryDelay = 1000;
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.event === 'snapshot' && Array.isArray(msg.tasks)) {
              for (const t of msg.tasks) handleTask(t, true);
            } else if (msg.event === 'task' && msg.task) {
              handleTask(msg.task, false);
            }
          } catch {
          }
        };
        ws.onclose = () => {
          if (!closed) {
            const delay = retryDelay;
            retryDelay = Math.min(15000, retryDelay * 2);
            timer = window.setTimeout(connect, delay);
            timers.push(timer);
          }
        };
      };

      connect();
    };

    // Siempre escuchar tareas del servidor principal (transferencias entre servidores)
    openTasksSocket(wsUrl('/ws/tasks'), null);
    if (activeNodeId !== null) {
      openTasksSocket(wsUrlWithNode('/ws/tasks'), activeNodeId);
    }

    return () => {
      closed = true;
      for (const id of timers) window.clearTimeout(id);
      for (const s of sockets) s.close();
    };
  }, [authenticated, authEnabled, activeNodeId]);

  useEffect(() => {
    if ((!authenticated && authEnabled) || activeView !== 'explorer' || !currentPath) return;
    let closed = false;
    let debounceTimer: number | undefined;
    const ws = new WebSocket(
      wsUrlWithNode(`/ws/watch?path=${encodeURIComponent(currentPath)}`)
    );
    ws.onmessage = () => {
      if (closed) return;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        if (!closed) void refreshDir();
      }, 500);
    };

  return () => {
      closed = true;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      ws.close();
    };
  }, [authenticated, authEnabled, activeView, currentPath, activeNodeId]);

  const uploadEntries = async (entries: DroppedFileEntry[]) => {
    if (!entries.length || !currentPath) return;
    let okCount = 0;
    for (const entry of entries) {
      const id = generateUUID();
      const relPath = entry.relativePath && entry.relativePath.includes('/') ? entry.relativePath : null;
      const useChunked = entry.file.size > 100 * 1024 * 1024;
      const onProgress = (loaded: number, total: number, speedBps: number) => {
        upsertTransfer({
          id,
          type: 'upload',
          label: entry.file.name,
          progress: total > 0 ? (loaded / total) * 100 : 0,
          processedBytes: loaded,
          totalBytes: total,
          speedBps,
          status: 'running',
          cancelFn: cancel,
        });
      };
      const { promise, cancel } = useChunked
        ? api.uploadFileResumable(currentPath, entry.file, relPath, onProgress)
        : api.uploadFile(currentPath, entry.file, relPath, onProgress);

      upsertTransfer({
        id,
        type: 'upload',
        label: entry.file.name,
        progress: 0,
        processedBytes: 0,
        totalBytes: entry.file.size,
        status: 'running',
        cancelFn: cancel,
      });

      try {
        await promise;
        okCount += 1;
        upsertTransfer({
          id,
          type: 'upload',
          label: entry.file.name,
          progress: 100,
          processedBytes: entry.file.size,
          totalBytes: entry.file.size,
          status: 'completed',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : t('Error al subir');
        const cancelled = msg === 'Subida cancelada';
        upsertTransfer({
          id,
          type: 'upload',
          label: entry.file.name,
          progress: 0,
          processedBytes: 0,
          totalBytes: entry.file.size,
          status: cancelled ? 'cancelled' : 'error',
          error: cancelled ? null : msg,
        });
      }
    }
    if (okCount > 0) {
      await refreshDir();
      addToast(t('{n} archivo(s) subido(s)', { n: okCount }), 'success');
    }
  };

  const handleOpenItem = (item: FileItem) => {
    if (item.is_dir) {
      void navigateTo(item.path);
      return;
    }
    if (isImageFile(item.name)) {
      setImageViewerPath(item.path);
      return;
    }
    if (isVideoFile(item.name)) {
      setMediaViewer({ item, kind: 'video' });
      return;
    }
    if (isAudioFile(item.name)) {
      const audioList = displayedItems.filter((f) => !f.is_dir && isAudioFile(f.name));
      const idx = audioList.findIndex((f) => f.path === item.path);
      if (audioList.length > 0 && idx >= 0) {
        setAudioQueue(audioList, idx);
      } else {
        setAudioQueue([item], 0);
      }
      return;
    }
    if (isPdfFile(item.name)) {
      setPdfItem(item);
      return;
    }
    if (isOfficeFile(item.name)) {
      setDocPreviewItem(item);
      return;
    }
    if (item.is_editable) {
      setEditorItem(item);
      return;
    }
    setDocPreviewItem(item);
  };

  const handleDownloadPaths = async (paths: string[]) => {
    if (!paths.length) return;
    if (paths.length === 1) {
      const target = displayedItems.find((i) => i.path === paths[0]);
      if (target && !target.is_dir) {
        const a = document.createElement('a');
        a.href = api.downloadUrl(target.path, false);
        a.download = target.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
    }
    try {
      addToast(t('Preparando descarga ZIP...'), 'info');
      await api.downloadZipBlob(paths);
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error al descargar ZIP'), 'error');
    }
  };

  const handleMoveTo = async (destPath: string, paths: string[]) => {
    try {
      await api.move(paths, destPath, 'rename');
      await refreshDir();
      clearSelection();
      addToast(t('Elementos movidos correctamente'), 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo mover'), 'error');
    }
  };

  const handlePaste = async () => {
    if (!clipboard || !currentPath) return;
    try {
      if (clipboard.mode === 'cut') {
        await api.move(clipboard.paths, currentPath, 'rename');
        setClipboard(null);
      } else {
        await api.copy(clipboard.paths, currentPath, 'rename');
      }
      await refreshDir();
      addToast(clipboard.mode === 'cut' ? t('Elementos movidos') : t('Elementos copiados'), 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('Error al pegar'), 'error');
    }
  };

  const handleTogglePin = async (item: FileItem) => {
    const existing = bookmarks.find((b) => b.path === item.path);
    try {
      if (existing) {
        await api.deleteBookmark(existing.id);
        addToast(t('Carpeta desanclada'), 'success');
      } else {
        await api.addBookmark(item.name, item.path, 'folder');
        addToast(t('Carpeta anclada en la barra lateral'), 'success');
      }
      await refreshSidebar();
    } catch (err) {
      addToast(err instanceof Error ? err.message : t('No se pudo actualizar el acceso'), 'error');
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeView !== 'explorer') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (editorItem || imageViewerPath || mediaViewer || pdfItem || inputModal || confirmDelete || moveCopyModal || propertiesItem || shareItem || showSettings || showAddLocation || showCreateSymlink) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAll();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        window.dispatchEvent(new Event('kova:focus-search'));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedPaths.length) {
        e.preventDefault();
        setClipboard({ mode: 'copy', paths: selectedPaths });
        addToast(t('{n} elemento(s) copiado(s)', { n: selectedPaths.length }), 'info');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && selectedPaths.length) {
        e.preventDefault();
        setClipboard({ mode: 'cut', paths: selectedPaths });
        addToast(t('{n} elemento(s) cortado(s)', { n: selectedPaths.length }), 'info');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clipboard) {
        e.preventDefault();
        void handlePaste();
      } else if (e.key === 'Delete' && selectedPaths.length) {
        e.preventDefault();
        setConfirmDelete(selectedPaths);
      } else if (e.key === 'F2' && selectedPaths.length === 1) {
        const it = displayedItems.find((i) => i.path === selectedPaths[0]);
        if (it) setInputModal({ kind: 'rename', item: it });
      } else if (e.key === 'Enter' && selectedPaths.length === 1) {
        const it = displayedItems.find((i) => i.path === selectedPaths[0]);
        if (it) handleOpenItem(it);
      } else if (e.key === 'Backspace' && breadcrumbs.length > 1) {
        e.preventDefault();
        void navigateTo(breadcrumbs[breadcrumbs.length - 2].path);
      } else if (e.key === 'Escape') {
        clearSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeView,
    editorItem,
    imageViewerPath,
    mediaViewer,
    pdfItem,
    inputModal,
    confirmDelete,
    moveCopyModal,
    propertiesItem,
    shareItem,
    showSettings,
    showAddLocation,
    showCreateSymlink,
    selectedPaths,
    clipboard,
    displayedItems,
    breadcrumbs,
    selectAll,
    clearSelection,
    setClipboard,
    addToast,
    navigateTo,
    handlePaste,
    handleOpenItem,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectedFileItems = useMemo(
    () => displayedItems.filter((i) => selectedPaths.includes(i.path)),
    [displayedItems, selectedPaths]
  );

  const paletteActions = useMemo(() => {
    const acts: {
      id: string;
      label: string;
      hint?: string;
      group: string;
      groupKey?: 'drives' | 'bookmarks' | 'actions';
      run: () => void;
    }[] = [
      {
        id: 'new-folder',
        label: t('Nueva carpeta'),
        group: t('Acciones'),
        groupKey: 'actions',
        run: () => setInputModal({ kind: 'new-folder' }),
      },
      {
        id: 'new-file',
        label: t('Nuevo archivo'),
        group: t('Acciones'),
        groupKey: 'actions',
        run: () => setInputModal({ kind: 'new-file' }),
      },
      {
        id: 'toggle-split',
        label: splitView ? t('Cerrar doble panel') : t('Abrir doble panel'),
        group: t('Vista'),
        groupKey: 'actions',
        run: () => {
          setActiveView('explorer');
          setSplitView((s) => !s);
        },
      },
      {
        id: 'go-disk-usage',
        label: t('Analizador de espacio'),
        group: t('Vistas'),
        groupKey: 'actions',
        run: () => {
          setDiskUsagePath(currentPath || systemInfo?.root_dir || '');
          setActiveView('disk-usage');
        },
      },
      {
        id: 'go-trash',
        label: t('Papelera'),
        group: t('Vistas'),
        groupKey: 'actions',
        run: () => setActiveView('trash'),
      },
      {
        id: 'go-shares',
        label: t('Compartido'),
        group: t('Vistas'),
        groupKey: 'actions',
        run: () => setActiveView('shares'),
      },
      {
        id: 'go-settings',
        label: t('Ajustes'),
        group: t('Vistas'),
        groupKey: 'actions',
        run: () => setShowSettings(true),
      },
    ];
    if (systemInfo?.terminal_enabled) {
      acts.push({
        id: 'open-terminal',
        label: t('Terminal SSH del servidor'),
        hint: t('Admin'),
        group: t('Remoto'),
        groupKey: 'actions',
        run: () => setTerminalState({ cwd: currentPath || systemInfo.root_dir }),
      });
    }
    bookmarks.forEach((bm) => {
      acts.push({
        id: `bm-${bm.id}`,
        label: bm.label,
        hint: bm.path,
        group: t('Accesos'),
        groupKey: 'bookmarks',
        run: () => void navigateTo(bm.path),
      });
    });
    return acts;
  }, [splitView, currentPath, systemInfo, bookmarks, t]);

  if (authLoading) {

  return (
      <div className="h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-secondary)] text-[14px]">
        {t('Cargando...')}
      </div>
    );
  }

  if (authEnabled && (setupRequired || !authenticated)) {

  return (
      <AuthScreen
        setupRequired={setupRequired}
        onSuccess={() => void checkAuth()}
      />
    );
  }

  return (
    <div
      className="relative h-screen w-screen overflow-hidden flex bg-[var(--bg-canvas)]"
      onDragOver={(e) => {
        if (activeView === 'explorer' && e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDraggingExternal(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingExternal(false);
      }}
      onDrop={(e) => {
        if (activeView === 'explorer' && e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDraggingExternal(false);
          void extractDroppedEntries(e.dataTransfer).then((entries) => uploadEntries(entries));
        }
      }}
    >
      <Sidebar
        onOpenAddLocation={() => setShowAddLocation(true)}
        onOpenSettings={() => setShowSettings(true)}
        onOpenSshTerminal={
          systemInfo?.terminal_enabled
            ? () => setTerminalState({ cwd: currentPath || systemInfo.root_dir || '' })
            : undefined
        }
        onAnalyzeDiskUsage={(path) => {
          setDiskUsagePath(path);
          setActiveView('disk-usage');
        }}
        onDropFilesToPath={(dest, paths) => void handleMoveTo(dest, paths)}
      />

      <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-[13.5px] text-[var(--text-secondary)]">
              {t('Cargando...')}
            </div>
          }
        >
        {activeView === 'trash' && <TrashView />}
        {activeView === 'shares' && <SharesView />}
        {activeView === 'disk-usage' && (
          <DiskUsageView
            initialPath={diskUsagePath || currentPath || systemInfo?.root_dir || ''}
            onOpenInExplorer={(path) => void navigateTo(path)}
            onScanDuplicates={(path) => {
              setDuplicatesPath(path);
              setActiveView('duplicates');
            }}
          />
        )}
        {activeView === 'duplicates' && (
          <DuplicatesView
            initialPath={duplicatesPath || currentPath || systemInfo?.root_dir || ''}
          />
        )}
        {activeView === 'monitor' && <MonitorView />}
        </Suspense>
        {activeView === 'explorer' && (
          <>
            <Header
              onNewFile={() => setInputModal({ kind: 'new-file' })}
              onNewFolder={() => setInputModal({ kind: 'new-folder' })}
              onNewSymlink={() => setShowCreateSymlink(true)}
              onUploadFiles={() => fileInputRef.current?.click()}
              onUploadFolder={() => folderInputRef.current?.click()}
              onRemoteDownload={() => setShowRemoteDownload(true)}
              onOpenCommandPalette={() => setShowCommandPalette(true)}
              onToggleElevation={() => void handleToggleElevation()}
              onDropFilesToPath={(dest, paths) => void handleMoveTo(dest, paths)}
            />

            <Toolbar
              totalCount={displayedItems.length}
              splitView={splitView}
              onToggleSplitView={() => setSplitView((prev) => !prev)}
              onBatchRename={() => setShowBatchRename(true)}
              onCompare={
                selectedFileItems.length === 2 &&
                !selectedFileItems[0].is_dir &&
                !selectedFileItems[1].is_dir
                  ? () => setDiffItems([selectedFileItems[0], selectedFileItems[1]])
                  : undefined
              }
              onBatchDownload={() => void handleDownloadPaths(selectedPaths)}
              onBatchMove={() => setMoveCopyModal({ mode: 'move', paths: selectedPaths })}
              onBatchCopy={() => setMoveCopyModal({ mode: 'copy', paths: selectedPaths })}
              onBatchCompress={() =>
                setInputModal({
                  kind: 'compress',
                  paths: selectedPaths,
                  defaultName: selectedPaths.length === 1 ? selectedPaths[0].split(/[\\/]/).pop() || t('archivo') : t('archivos'),
                })
              }
              onBatchDelete={() => setConfirmDelete(selectedPaths)}
            />

            {loadingItems && displayedItems.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-[13.5px] text-[var(--text-secondary)]">
                {t('Cargando carpeta...')}
              </div>
            ) : viewMode === 'grid' ? (
              <FileGrid
                items={displayedItems}
                onOpenItem={handleOpenItem}
                onItemContextMenu={(e, item) =>
                  setContextMenu({ x: e.clientX, y: e.clientY, item })
                }
                onEmptyContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, item: null });
                }}
                onDropFilesToPath={(dest, paths) => void handleMoveTo(dest, paths)}
                onUploadFiles={() => fileInputRef.current?.click()}
              />
            ) : (
              <FileList
                items={displayedItems}
                onOpenItem={handleOpenItem}
                onItemContextMenu={(e, item) =>
                  setContextMenu({ x: e.clientX, y: e.clientY, item })
                }
                onEmptyContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, item: null });
                }}
              />
            )}
          </>
        )}
      </main>

      {activeView === 'explorer' && splitView && (
        <Suspense fallback={null}>
          <SplitPanePanel
            initialPath={currentPath || systemInfo?.root_dir || ''}
            selectedPaths={selectedPaths}
            onClose={() => setSplitView(false)}
            onTransferDone={() => void refreshDir()}
          />
        </Suspense>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []).map((file) => ({
            file,
            relativePath: file.name,
          }));
          void uploadEntries(files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []).map((file) => ({
            file,
            relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
          }));
          void uploadEntries(files);
          e.target.value = '';
        }}
      />

      {draggingExternal && (
        <div
          className="fixed inset-0 z-50 bg-[#0891B2]/10 border-2 border-dashed border-[#0891B2] flex items-center justify-center pointer-events-none"
        >
          <div className="bg-[var(--bg-elevated)] rounded-3xl px-8 py-6 menu-shadow flex flex-col items-center gap-2 text-center">
            <Upload className="w-10 h-10 text-[var(--accent)]" />
            <p className="text-[16px] font-bold text-[var(--text-primary)]">
              {t('Suelta los archivos o carpetas aquí')}
            </p>
            <p className="text-[13px] text-[var(--text-secondary)]">
              {t('Se subirán a {name}', {
                name: breadcrumbs[breadcrumbs.length - 1]?.name || t('la carpeta actual'),
              })}
            </p>
          </div>
        </div>
      )}

      <ContextMenu
        menu={contextMenu}
        isPinned={Boolean(contextMenu?.item && bookmarks.some((b) => b.path === contextMenu.item!.path))}
        hasClipboard={Boolean(clipboard)}
        onClose={() => setContextMenu(null)}
        onOpen={handleOpenItem}
        onPreview={handleOpenItem}
        onDownload={(item) => void handleDownloadPaths([item.path])}
        onRename={(item) => setInputModal({ kind: 'rename', item })}
        onCut={(item) => {
          setClipboard({ mode: 'cut', paths: [item.path] });
          addToast(t('Elemento cortado'), 'info');
        }}
        onCopy={(item) => {
          setClipboard({ mode: 'copy', paths: [item.path] });
          addToast(t('Elemento copiado'), 'info');
        }}
        onDuplicate={(item) => {
          void api
            .copy([item.path], currentPath, 'rename')
            .then(() => {
              void refreshDir();
              addToast(t('Elemento duplicado'), 'success');
            })
            .catch((err) => addToast(err instanceof Error ? err.message : t('Error al duplicar'), 'error'));
        }}
        onMoveTo={(item) => setMoveCopyModal({ mode: 'move', paths: [item.path] })}
        onCompress={(item) =>
          setInputModal({ kind: 'compress', paths: [item.path], defaultName: item.name })
        }
        onBrowseArchive={(item) => setArchiveItem(item)}
        onExtract={(item) => {
          void api
            .extract(item.path, currentPath)
            .then(() => addToast(t('Extracción iniciada'), 'info'))
            .catch((err) => addToast(err instanceof Error ? err.message : t('Error al extraer'), 'error'));
        }}
        onViewLog={(item) => setLogItem(item)}
        onOpenTerminal={
          systemInfo?.terminal_enabled
            ? (item) => setTerminalState({ cwd: item.path })
            : undefined
        }
        onShare={(item) => setShareItem(item)}
        onTogglePin={(item) => void handleTogglePin(item)}
        onAnalyzeDiskUsage={(item) => {
          setDiskUsagePath(item.path);
          setActiveView('disk-usage');
        }}
        onFindDuplicates={(item) => {
          setDuplicatesPath(item.path);
          setActiveView('duplicates');
        }}
        onCopyPath={(item) => {
          void copyToClipboard(item.path).then((ok) =>
            addToast(ok ? t('Ruta copiada') : t('No se pudo copiar'), ok ? 'success' : 'error')
          );
        }}
        onTags={(item) => setTagItem(item)}
        onProperties={(item) => setPropertiesItem(item)}
        onDelete={(item) => setConfirmDelete([item.path])}
        onNewFile={() => setInputModal({ kind: 'new-file' })}
        onNewFolder={() => setInputModal({ kind: 'new-folder' })}
        onNewSymlink={() => setShowCreateSymlink(true)}
        onUploadFiles={() => fileInputRef.current?.click()}
        onUploadFolder={() => folderInputRef.current?.click()}
        onPaste={() => void handlePaste()}
        onRefresh={() => void refreshDir()}
      />

      {showAddLocation && <AddLocationModal onClose={() => setShowAddLocation(false)} />}
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal
            onClose={() => setShowSettings(false)}
            onLoggedOut={() => setAuthState({ authenticated: false, user: null })}
          />
        </Suspense>
      )}
      {tagItem && (
        <TagFileModal
          item={tagItem}
          onChanged={() => window.dispatchEvent(new Event('kova:tags-changed'))}
          onClose={() => setTagItem(null)}
        />
      )}

      {inputModal?.kind === 'new-file' && (
        <InputModal
          title={t('Nuevo archivo')}
          label={t('Nombre del archivo')}
          placeholder="notas.txt"
          submitLabel={t('Crear')}
          onClose={() => setInputModal(null)}
          onSubmit={(name) => {
            void api
              .touch(currentPath, name)
              .then(() => {
                void refreshDir();
                addToast(t('Archivo creado'), 'success');
              })
              .catch((err) => addToast(err instanceof Error ? err.message : t('Error al crear'), 'error'));
          }}
        />
      )}

      {inputModal?.kind === 'new-folder' && (
        <InputModal
          title={t('Nueva carpeta')}
          label={t('Nombre de la carpeta')}
          placeholder={t('Nueva carpeta')}
          submitLabel={t('Crear')}
          onClose={() => setInputModal(null)}
          onSubmit={(name) => {
            void api
              .mkdir(currentPath, name)
              .then(() => {
                void refreshDir();
                addToast(t('Carpeta creada'), 'success');
              })
              .catch((err) => addToast(err instanceof Error ? err.message : t('Error al crear'), 'error'));
          }}
        />
      )}

      {inputModal?.kind === 'rename' && (
        <InputModal
          title={t('Renombrar')}
          label={t('Nuevo nombre')}
          defaultValue={inputModal.item.name}
          submitLabel={t('Renombrar')}
          onClose={() => setInputModal(null)}
          onSubmit={(name) => {
            const oldName = inputModal.item.name;
            void api
              .rename(inputModal.item.path, name)
              .then((res) => {
                void refreshDir();
                const newPath = res.item?.path;
                addToast(
                  t('Elemento renombrado'),
                  'success',
                  newPath && oldName !== name
                    ? {
                        label: t('Deshacer'),
                        onClick: () => {
                          void api
                            .rename(newPath, oldName)
                            .then(() => {
                              void refreshDir();
                              addToast(t('Cambio deshecho'), 'info');
                            })
                            .catch((err) =>
                              addToast(err instanceof Error ? err.message : t('Error al deshacer'), 'error')
                            );
                        },
                      }
                    : undefined
                );
              })
              .catch((err) => addToast(err instanceof Error ? err.message : t('Error al renombrar'), 'error'));
          }}
        />
      )}

      {inputModal?.kind === 'compress' && (
        <InputModal
          title={t('Comprimir elementos')}
          label={t('Nombre del archivo comprimido')}
          defaultValue={inputModal.defaultName}
          submitLabel={t('Comprimir')}
          extraFormatSelect
          onClose={() => setInputModal(null)}
          onSubmit={(name, fmt) => {
            void api
              .compress(inputModal.paths, name, fmt || 'zip')
              .then(() => addToast(t('Compresión iniciada'), 'info'))
              .catch((err) => addToast(err instanceof Error ? err.message : t('Error al comprimir'), 'error'));
          }}
        />
      )}

      {showCreateSymlink && (
        <CreateSymlinkModal
          parentPath={currentPath}
          onCreated={() => void refreshDir()}
          onClose={() => setShowCreateSymlink(false)}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title={t('Eliminar elementos')}
          message={t('¿Qué deseas hacer con {n} elemento(s)?', { n: confirmDelete.length })}
          permanentToggle
          onClose={() => setConfirmDelete(null)}
          onConfirm={(permanent) => {
            void api
              .remove(confirmDelete, permanent)
              .then((res) => {
                clearSelection();
                void refreshDir();
                const trashIds = !permanent
                  ? (res.trash_items || []).map((it) => it.id).filter(Boolean)
                  : [];
                addToast(
                  permanent ? t('Elementos eliminados definitivamente') : t('Elementos movidos a la papelera'),
                  'success',
                  trashIds.length > 0
                    ? {
                        label: t('Deshacer'),
                        onClick: () => {
                          void api
                            .restoreTrash(trashIds)
                            .then(() => {
                              void refreshDir();
                              addToast(t('Elementos restaurados'), 'info');
                            })
                            .catch((err) =>
                              addToast(err instanceof Error ? err.message : t('Error al deshacer'), 'error')
                            );
                        },
                      }
                    : undefined
                );
              })
              .catch((err) => addToast(err instanceof Error ? err.message : t('Error al eliminar'), 'error'));
          }}
        />
      )}

      {moveCopyModal && systemInfo && (
        <MoveCopyTreeModal
          mode={moveCopyModal.mode}
          rootDir={systemInfo.root_dir}
          initialPath={currentPath}
          count={moveCopyModal.paths.length}
          onClose={() => setMoveCopyModal(null)}
          onConfirm={(dest) => {
            const op =
              moveCopyModal.mode === 'move'
                ? api.move(moveCopyModal.paths, dest, 'rename')
                : api.copy(moveCopyModal.paths, dest, 'rename');
            void op
              .then(() => {
                clearSelection();
                void refreshDir();
                addToast(
                  moveCopyModal.mode === 'move' ? t('Elementos movidos') : t('Copia iniciada / completada'),
                  'success'
                );
              })
              .catch((err) => addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error'));
          }}
        />
      )}

      {propertiesItem && (
        <PropertiesChmodModal
          item={propertiesItem}
          onUpdated={() => void refreshDir()}
          onClose={() => setPropertiesItem(null)}
        />
      )}

      {shareItem && <CreateShareModal item={shareItem} onClose={() => setShareItem(null)} />}

      {showElevateModal && (
        <ElevateModal
          onSuccess={() => {
            setShowElevateModal(false);
            const resolver = elevationResolverRef.current;
            elevationResolverRef.current = null;
            resolver?.(true);
          }}
          onCancel={() => {
            setShowElevateModal(false);
            const resolver = elevationResolverRef.current;
            elevationResolverRef.current = null;
            resolver?.(false);
          }}
        />
      )}

      <Suspense fallback={null}>
        {editorItem && (
          <CodeEditorModal
            item={editorItem}
            onClose={() => setEditorItem(null)}
            onSaved={() => void refreshDir()}
          />
        )}
        {imageViewerPath && (
          <ImageViewer
            images={imageItems}
            initialPath={imageViewerPath}
            onClose={() => setImageViewerPath(null)}
          />
        )}
        {mediaViewer && (
          <MediaPlayer
            item={mediaViewer.item}
            kind={mediaViewer.kind}
            videos={mediaViewer.kind === 'video' ? videoItems : undefined}
            onSelectVideo={(next) => setMediaViewer({ item: next, kind: 'video' })}
            onClose={() => setMediaViewer(null)}
          />
        )}
        {pdfItem && <PdfViewer item={pdfItem} onClose={() => setPdfItem(null)} />}
        {docPreviewItem && (
          <DocumentPreviewModal item={docPreviewItem} onClose={() => setDocPreviewItem(null)} />
        )}
        {archiveItem && (
          <ArchiveBrowserModal
            item={archiveItem}
            currentPath={currentPath}
            onExtracted={() => void refreshDir()}
            onClose={() => setArchiveItem(null)}
          />
        )}
        {logItem && <LogViewerModal item={logItem} onClose={() => setLogItem(null)} />}
        {showRemoteDownload && (
          <RemoteDownloadModal destination={currentPath} onClose={() => setShowRemoteDownload(false)} />
        )}
        {terminalState && (
          <TerminalModal
            cwd={terminalState.cwd}
            initialSshHost={terminalState.host}
            initialSshPort={terminalState.port}
            initialSshUser={terminalState.username}
            onClose={() => setTerminalState(null)}
          />
        )}
        {showBatchRename && selectedFileItems.length > 0 && (
          <BatchRenameModal
            items={selectedFileItems}
            onClose={() => setShowBatchRename(false)}
            onSuccess={() => void refreshDir()}
          />
        )}
        {diffItems && (
          <DiffViewerModal
            left={diffItems[0]}
            right={diffItems[1]}
            onClose={() => setDiffItems(null)}
          />
        )}
        {showCommandPalette && (
          <CommandPaletteModal
            actions={paletteActions}
            onClose={() => setShowCommandPalette(false)}
          />
        )}
      </Suspense>

      <TransferWidget />
      <AudioMiniPlayer />

      <div className="fixed top-4 right-4 z-[60] flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-menu)] menu-shadow text-[13px] text-[var(--text-primary)] max-w-sm"
          >
            {t.kind === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
            {t.kind === 'error' && <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />}
            {t.kind === 'info' && <Info className="w-4 h-4 text-[var(--primary)] shrink-0" />}
            <span className="flex-1">{t.text}</span>
            {t.action && (
              <button
                type="button"
                onClick={() => {
                  const fn = t.action?.onClick;
                  dismissToast(t.id);
                  fn?.();
                }}
                className="shrink-0 px-2 py-0.5 rounded-lg bg-[var(--bg-active)] text-[var(--accent)] text-[12px] font-semibold hover:opacity-90 cursor-pointer"
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
