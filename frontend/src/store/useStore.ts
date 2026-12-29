import { create } from 'zustand';
import { api, setApiNodeId } from '../api/client';
import type {
  ActiveView,
  AuthUser,
  Bookmark,
  Breadcrumb,
  ClipboardState,
  DriveInfo,
  FileItem,
  LocationInfo,
  NodeRecord,
  SortField,
  SortOrder,
  SystemInfo,
  ToastMessage,
  TransferItem,
  ViewMode,
} from '../types';
import { translateDynamic, type Language } from '../i18n';
import { generateUUID } from '../utils/compat';

const PREFS_KEY = 'kova_prefs_v1';
let activeNavController: AbortController | null = null;

interface SavedPrefs {
  viewMode: ViewMode;
  showHidden: boolean;
  singleClickOpen: boolean;
  darkMode: boolean;
  sortField: SortField;
  sortOrder: SortOrder;
  language: Language;
}

function getSystemDarkMode(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function hasSavedDarkMode(): boolean {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return typeof parsed?.darkMode === 'boolean';
  } catch {
    return false;
  }
}

function loadPrefs(): SavedPrefs {
  const sysDark = getSystemDarkMode();
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        viewMode: parsed.viewMode === 'list' ? 'list' : 'grid',
        showHidden: Boolean(parsed.showHidden),
        singleClickOpen: Boolean(parsed.singleClickOpen),
        darkMode: typeof parsed.darkMode === 'boolean' ? parsed.darkMode : sysDark,
        sortField: ['name', 'date', 'size', 'type'].includes(parsed.sortField) ? parsed.sortField : 'name',
        sortOrder: parsed.sortOrder === 'desc' ? 'desc' : 'asc',
        language: parsed.language === 'en' ? 'en' : 'es',
      };
    }
  } catch {
  }
  return {
    viewMode: 'grid',
    showHidden: false,
    singleClickOpen: false,
    darkMode: sysDark,
    sortField: 'name',
    sortOrder: 'asc',
    language: 'es',
  };
}

function savePrefs(prefs: SavedPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
  }
}

const initialPrefs = loadPrefs();
if (typeof document !== 'undefined') {
  document.documentElement.classList.toggle('dark', initialPrefs.darkMode);
  document.documentElement.lang = initialPrefs.language;
}

interface AppState {
  authLoading: boolean;
  authEnabled: boolean;
  setupRequired: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  elevationRequired: boolean;
  elevated: boolean;
  elevatedUntil: number | null;
  elevationTtlMinutes: number;

  activeView: ActiveView;
  mobileSidebarOpen: boolean;
  systemInfo: SystemInfo | null;
  bookmarks: Bookmark[];
  drives: DriveInfo[];
  locations: LocationInfo[];
  nodes: NodeRecord[];
  activeNodeId: number | null;

  currentPath: string;
  breadcrumbs: Breadcrumb[];
  items: FileItem[];
  loadingItems: boolean;
  selectedPaths: string[];
  lastSelectedPath: string | null;
  clipboard: ClipboardState | null;
  searchQuery: string;
  searchResults: FileItem[] | null;

  viewMode: ViewMode;
  showHidden: boolean;
  singleClickOpen: boolean;
  darkMode: boolean;
  sortField: SortField;
  sortOrder: SortOrder;
  language: Language;

  transfers: TransferItem[];
  transfersMinimized: boolean;
  transferRefreshTick: number;
  toasts: ToastMessage[];
  audioQueue: FileItem[];
  audioIndex: number;
  audioNodeId: number | null;

  setAuthState: (
    s: Partial<
      Pick<
        AppState,
        | 'authLoading'
        | 'authEnabled'
        | 'setupRequired'
        | 'authenticated'
        | 'user'
        | 'elevationRequired'
        | 'elevated'
        | 'elevatedUntil'
        | 'elevationTtlMinutes'
      >
    >
  ) => void;
  setActiveView: (v: ActiveView) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  loadBootstrap: () => Promise<void>;
  refreshSidebar: () => Promise<void>;
  refreshNodes: () => Promise<void>;
  setActiveNodeId: (id: number | null) => Promise<void>;
  navigateTo: (path?: string | null) => Promise<void>;
  refreshDir: () => Promise<void>;
  setSelectedPaths: (paths: string[], last?: string | null) => void;
  toggleSelect: (path: string, multi: boolean) => void;
  clearSelection: () => void;
  selectAll: () => void;
  setClipboard: (clip: ClipboardState | null) => void;
  setSearchQuery: (q: string) => void;
  setSearchResults: (items: FileItem[] | null) => void;

  setViewMode: (m: ViewMode) => void;
  setShowHidden: (v: boolean) => void;
  setSingleClickOpen: (v: boolean) => void;
  setDarkMode: (v: boolean) => void;
  setSort: (field: SortField, order: SortOrder) => void;
  setLanguage: (lang: Language) => void;

  upsertTransfer: (t: TransferItem) => void;
  removeTransfer: (id: string) => void;
  setTransfersMinimized: (min: boolean) => void;
  bumpTransferRefreshTick: () => void;

  addToast: (text: string, kind?: ToastMessage['kind'], action?: ToastMessage['action']) => void;
  dismissToast: (id: string) => void;
  setAudioQueue: (items: FileItem[], index: number, nodeId?: number | null) => void;
  clearAudioQueue: () => void;
}

export const useStore = create<AppState>((set, get) => ({
  authLoading: true,
  authEnabled: true,
  setupRequired: false,
  authenticated: false,
  user: null,
  elevationRequired: false,
  elevated: false,
  elevatedUntil: null,
  elevationTtlMinutes: 15,

  activeView: 'explorer',
  mobileSidebarOpen: false,
  systemInfo: null,
  bookmarks: [],
  drives: [],
  locations: [],
  nodes: [],
  activeNodeId: null,

  currentPath: '',
  breadcrumbs: [],
  items: [],
  loadingItems: false,
  selectedPaths: [],
  lastSelectedPath: null,
  clipboard: null,
  searchQuery: '',
  searchResults: null,

  viewMode: initialPrefs.viewMode,
  showHidden: initialPrefs.showHidden,
  singleClickOpen: initialPrefs.singleClickOpen,
  darkMode: initialPrefs.darkMode,
  sortField: initialPrefs.sortField,
  sortOrder: initialPrefs.sortOrder,
  language: initialPrefs.language,

  transfers: [],
  transfersMinimized: false,
  transferRefreshTick: 0,
  toasts: [],
  audioQueue: [],
  audioIndex: -1,
  audioNodeId: null,

  setAuthState: (s) => set(s),
  setActiveView: (v) => set({ activeView: v, mobileSidebarOpen: false }),
  setMobileSidebarOpen: (open) => set({ mobileSidebarOpen: open }),

  loadBootstrap: async () => {
    set({ loadingItems: true });
    try {
      const nodesRes = await api.listNodes().catch(() => ({ nodes: [] as NodeRecord[] }));
      const currentNodeId = get().activeNodeId;
      if (currentNodeId !== null && !nodesRes.nodes.some((n) => n.id === currentNodeId)) {
        setApiNodeId(null);
        set({ activeNodeId: null });
      }
      set({ nodes: nodesRes.nodes });

      const [info, bmRes, drvRes, locRes] = await Promise.all([
        api.systemInfo(),
        api.bookmarks(),
        api.drives(),
        api.locations(),
      ]);
      set({
        systemInfo: info,
        bookmarks: bmRes.bookmarks,
        drives: drvRes.drives,
        locations: locRes.locations,
      });
      await get().navigateTo(info.root_dir);
    } catch (err) {
      get().addToast(err instanceof Error ? err.message : 'Error al cargar el sistema', 'error');
    }
  },

  refreshNodes: async () => {
    try {
      const res = await api.listNodes();
      const currentNodeId = get().activeNodeId;
      set({ nodes: res.nodes });
      if (currentNodeId !== null && !res.nodes.some((n) => n.id === currentNodeId)) {
        await get().setActiveNodeId(null);
      }
    } catch {
    }
  },

  setActiveNodeId: async (id) => {
    setApiNodeId(id);
    set({
      activeNodeId: id,
      activeView: 'explorer',
      selectedPaths: [],
      lastSelectedPath: null,
      clipboard: null,
      searchQuery: '',
      searchResults: null,
      currentPath: '',
      breadcrumbs: [],
      items: [],
      mobileSidebarOpen: false,
    });
    await get().loadBootstrap();
  },

  refreshSidebar: async () => {
    try {
      const [bmRes, drvRes, locRes] = await Promise.all([
        api.bookmarks(),
        api.drives(),
        api.locations(),
      ]);
      set({
        bookmarks: bmRes.bookmarks,
        drives: drvRes.drives,
        locations: locRes.locations,
      });
    } catch {
    }
  },

  navigateTo: async (path) => {
    if (activeNavController) {
      activeNavController.abort();
    }
    const controller = new AbortController();
    activeNavController = controller;

    const { showHidden, sortField, sortOrder } = get();
    set({
      loadingItems: true,
      activeView: 'explorer',
      mobileSidebarOpen: false,
      searchQuery: '',
      searchResults: null,
    });
    try {
      const res = await api.listDir(
        path ?? null,
        showHidden,
        sortField,
        sortOrder,
        controller.signal
      );
      if (activeNavController !== controller) return;
      set({
        currentPath: res.current_path,
        breadcrumbs: res.breadcrumbs,
        items: res.items,
        selectedPaths: [],
        lastSelectedPath: null,
        loadingItems: false,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (activeNavController !== controller) return;
      set({ loadingItems: false });
      get().addToast(err instanceof Error ? err.message : 'No se pudo abrir la carpeta', 'error');
    }
  },

  refreshDir: async () => {
    const { currentPath, showHidden, sortField, sortOrder } = get();
    if (!currentPath) return;
    set({ loadingItems: true });
    try {
      const res = await api.listDir(currentPath, showHidden, sortField, sortOrder);
      set({
        currentPath: res.current_path,
        breadcrumbs: res.breadcrumbs,
        items: res.items,
        loadingItems: false,
      });
    } catch (err) {
      set({ loadingItems: false });
      get().addToast(err instanceof Error ? err.message : 'Error al actualizar la carpeta', 'error');
    }
  },

  setSelectedPaths: (paths, last = null) => set({ selectedPaths: paths, lastSelectedPath: last }),
  toggleSelect: (path, multi) => {
    const current = get().selectedPaths;
    if (!multi) {
      set({ selectedPaths: [path], lastSelectedPath: path });
      return;
    }
    if (current.includes(path)) {
      set({ selectedPaths: current.filter((p) => p !== path), lastSelectedPath: path });
    } else {
      set({ selectedPaths: [...current, path], lastSelectedPath: path });
    }
  },
  clearSelection: () => set({ selectedPaths: [], lastSelectedPath: null }),
  selectAll: () => {
    const source = get().searchResults ?? get().items;
    set({ selectedPaths: source.map((i) => i.path) });
  },
  setClipboard: (clip) => set({ clipboard: clip }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setSearchResults: (items) => set({ searchResults: items }),

  setViewMode: (m) => {
    set({ viewMode: m });
    const s = get();
    savePrefs({
      viewMode: m,
      showHidden: s.showHidden,
      singleClickOpen: s.singleClickOpen,
      darkMode: s.darkMode,
      sortField: s.sortField,
      sortOrder: s.sortOrder,
      language: s.language,
    });
  },
  setShowHidden: (v) => {
    set({ showHidden: v });
    const s = get();
    savePrefs({
      viewMode: s.viewMode,
      showHidden: v,
      singleClickOpen: s.singleClickOpen,
      darkMode: s.darkMode,
      sortField: s.sortField,
      sortOrder: s.sortOrder,
      language: s.language,
    });
    void s.refreshDir();
  },
  setSingleClickOpen: (v) => {
    set({ singleClickOpen: v });
    const s = get();
    savePrefs({
      viewMode: s.viewMode,
      showHidden: s.showHidden,
      singleClickOpen: v,
      darkMode: s.darkMode,
      sortField: s.sortField,
      sortOrder: s.sortOrder,
      language: s.language,
    });
  },
  setDarkMode: (v) => {
    set({ darkMode: v });
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', v);
    }
    const s = get();
    savePrefs({
      viewMode: s.viewMode,
      showHidden: s.showHidden,
      singleClickOpen: s.singleClickOpen,
      darkMode: v,
      sortField: s.sortField,
      sortOrder: s.sortOrder,
      language: s.language,
    });
  },
  setSort: (field, order) => {
    set({ sortField: field, sortOrder: order });
    const s = get();
    savePrefs({
      viewMode: s.viewMode,
      showHidden: s.showHidden,
      singleClickOpen: s.singleClickOpen,
      darkMode: s.darkMode,
      sortField: field,
      sortOrder: order,
      language: s.language,
    });
    void s.refreshDir();
  },
  setLanguage: (lang) => {
    set({ language: lang });
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
    const s = get();
    savePrefs({
      viewMode: s.viewMode,
      showHidden: s.showHidden,
      singleClickOpen: s.singleClickOpen,
      darkMode: s.darkMode,
      sortField: s.sortField,
      sortOrder: s.sortOrder,
      language: lang,
    });
  },

  upsertTransfer: (t) =>
    set((state) => {
      const idx = state.transfers.findIndex((x) => x.id === t.id);
      if (idx >= 0) {
        const next = [...state.transfers];
        next[idx] = { ...next[idx], ...t };
        return { transfers: next };
      }
      return { transfers: [t, ...state.transfers].slice(0, 30), transfersMinimized: false };
    }),
  removeTransfer: (id) =>
    set((state) => ({ transfers: state.transfers.filter((x) => x.id !== id) })),
  setTransfersMinimized: (min) => set({ transfersMinimized: min }),
  bumpTransferRefreshTick: () => set((s) => ({ transferRefreshTick: s.transferRefreshTick + 1 })),

  addToast: (text, kind = 'info', action) => {
    const id = generateUUID();
    const lang = get().language;
    const localized = translateDynamic(text, lang);
    set((state) => ({ toasts: [...state.toasts, { id, kind, text: localized, action }] }));
    globalThis.setTimeout(() => {
      get().dismissToast(id);
    }, action ? 7000 : 3800);
  },
  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
  setAudioQueue: (items, index, nodeId) =>
    set((state) => ({
      audioQueue: items,
      audioIndex: index,
      audioNodeId: nodeId !== undefined ? nodeId : state.activeNodeId,
    })),
  clearAudioQueue: () => set({ audioQueue: [], audioIndex: -1, audioNodeId: null }),
}));

if (typeof window !== 'undefined' && window.matchMedia) {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = (e: MediaQueryListEvent) => {
    if (hasSavedDarkMode()) return;
    document.documentElement.classList.toggle('dark', e.matches);
    useStore.setState({ darkMode: e.matches });
  };
  if (media.addEventListener) {
    media.addEventListener('change', onChange);
  }
}
