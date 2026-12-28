import { tStatic } from '../i18n';
import type {
  ArchiveEntry,
  AuditLogRecord,
  AuthStatus,
  BackupJobRecord,
  Bookmark,
  Breadcrumb,
  DiskUsageResponse,
  DockerContainer,
  DriveInfo,
  FileItem,
  FileRevision,
  LocationInfo,
  MediaProbeResponse,
  NodeRecord,
  NodeTestResult,
  OfficePreviewResponse,
  PasskeyRecord,
  SearchFilters,
  SessionRecord,
  ShareRecord,
  SmartStatus,
  SmbShareRecord,
  SortField,
  SortOrder,
  SshProfile,
  SystemInfo,
  SystemMetrics,
  TaskRecord,
  TrashItem,
  UpdateCheckResult,
  UserRecord,
} from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;
let elevationHandler: (() => Promise<boolean>) | null = null;
let activeNodeId: number | null = null;

export function setUnauthorizedHandler(fn: () => void) {
  unauthorizedHandler = fn;
}

export function setElevationHandler(fn: (() => Promise<boolean>) | null) {
  elevationHandler = fn;
}

export function setApiNodeId(id: number | null) {
  activeNodeId = id;
}

function nodeHeaders(): Record<string, string> {
  return activeNodeId !== null ? { 'X-Kova-Node': String(activeNodeId) } : {};
}

function appendNodeParam(url: string): string {
  if (activeNodeId === null) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}node=${activeNodeId}`;
}

export function wsUrlWithNode(pathWithQuery: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const base = `${proto}://${window.location.host}${pathWithQuery}`;
  return appendNodeParam(base);
}

async function request<T>(url: string, options?: RequestInit, _retriedElevation = false): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...(options?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...nodeHeaders(),
      ...(options?.headers || {}),
    },
  });

  if (
    res.status === 428 &&
    !_retriedElevation &&
    elevationHandler &&
    !url.includes('/api/auth/elevate')
  ) {
    const ok = await elevationHandler();
    if (ok) {
      return request<T>(url, options, true);
    }
  }

  if (res.status === 401 && !url.includes('/api/auth/login') && !url.includes('/api/auth/elevate') && !url.startsWith('/api/public/')) {
    if (unauthorizedHandler) unauthorizedHandler();
  }

  if (!res.ok) {
    let detail = `Error ${res.status}`;
    try {
      const data = await res.json();
      detail = data.detail || data.message || detail;
    } catch {
    }
    throw new ApiError(detail, res.status);
  }

  return (await res.json()) as T;
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/auth/status'),
  setupAdmin: (username: string, password: string) =>
    request<{ ok: boolean; user: { id: number; username: string } }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string, totp_code?: string) =>
    request<{ ok: boolean; user: { id: number; username: string; role?: string; totp_enabled?: boolean } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, ...(totp_code ? { totp_code } : {}) }),
    }),
  setup2FA: () =>
    request<{ secret: string; otpauth_uri: string }>('/api/auth/2fa/setup', { method: 'POST' }),
  enable2FA: (code: string) =>
    request<{ ok: boolean; recovery_codes: string[] }>('/api/auth/2fa/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disable2FA: () =>
    request<{ ok: boolean }>('/api/auth/2fa/disable', { method: 'POST' }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  elevate: (password: string, totp_code?: string) =>
    request<{ ok: boolean; elevated: boolean; elevated_until: number | null; ttl_minutes: number }>(
      '/api/auth/elevate',
      {
        method: 'POST',
        body: JSON.stringify({ password, ...(totp_code ? { totp_code } : {}) }),
      }
    ),
  revokeElevation: () =>
    request<{ ok: boolean; elevated: boolean; elevated_until: null }>('/api/auth/elevate/revoke', {
      method: 'POST',
    }),
  listSessions: () => request<{ sessions: SessionRecord[] }>('/api/auth/sessions'),
  revokeSession: (sessionId: string) =>
    request<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
  revokeOtherSessions: () =>
    request<{ ok: boolean; revoked: number }>('/api/auth/sessions/revoke-others', {
      method: 'POST',
    }),
  changePassword: (current_password: string, new_password: string) =>
    request<{ ok: boolean; message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),

  systemInfo: () => request<SystemInfo>('/api/system/info'),
  systemMetrics: () => request<SystemMetrics>('/api/system/metrics'),
  systemSmart: () => request<SmartStatus>('/api/system/smart'),
  exportDbUrl: () => '/api/system/export-db',
  downloadExportDb: async (_retriedElevation = false): Promise<void> => {
    const res = await fetch('/api/system/export-db', { credentials: 'include' });
    if (res.status === 428 && !_retriedElevation && elevationHandler) {
      const ok = await elevationHandler();
      if (ok) return api.downloadExportDb(true);
    }
    if (res.status === 401 && unauthorizedHandler) unauthorizedHandler();
    if (!res.ok) {
      let detail = `Error ${res.status}`;
      try {
        const data = await res.json();
        detail = data.detail || data.message || detail;
      } catch {
      }
      throw new ApiError(detail, res.status);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const cd = res.headers.get('content-disposition') || '';
    const match = cd.match(/filename="?([^";]+)"?/i);
    a.download = match ? match[1] : 'kova-config.db';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  dockerContainers: () => request<{ containers: DockerContainer[] }>('/api/docker/containers'),
  dockerLogs: (id: string, tail = 120) =>
    request<{ id: string; logs: string }>(`/api/docker/containers/${encodeURIComponent(id)}/logs?tail=${tail}`),
  dockerAction: (id: string, action: 'start' | 'stop' | 'restart') =>
    request<{ ok: boolean; id: string; action: string }>(`/api/docker/containers/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
    }),
  listTags: () => request<{ tags: { tag: string; color: string; count: number }[] }>('/api/tags'),
  getPathTags: (path: string) =>
    request<{ tags: { tag: string; color: string; created_at: string }[] }>(
      `/api/tags/path?path=${encodeURIComponent(path)}`
    ),
  assignTag: (path: string, tag: string, color: string) =>
    request<{ ok: boolean; path: string; tag: string; color: string }>('/api/tags/assign', {
      method: 'POST',
      body: JSON.stringify({ path, tag, color }),
    }),
  removeTag: (path: string, tag: string) =>
    request<{ ok: boolean }>('/api/tags/assign', {
      method: 'DELETE',
      body: JSON.stringify({ path, tag }),
    }),
  listTaggedFiles: (tag: string) =>
    request<{ tag: string; items: FileItem[] }>(`/api/tags/files?tag=${encodeURIComponent(tag)}`),
  checkUpdate: (force = false) =>
    request<UpdateCheckResult>(`/api/system/check-update${force ? '?force=true' : ''}`),
  drives: () => request<{ drives: DriveInfo[] }>('/api/system/drives'),
  locations: () => request<{ locations: LocationInfo[] }>('/api/locations'),
  addLocation: (label: string, path: string) =>
    request<{ location: LocationInfo }>('/api/locations', {
      method: 'POST',
      body: JSON.stringify({ label, path }),
    }),
  deleteLocation: (id: number) =>
    request<{ ok: boolean }>(`/api/locations/${id}`, { method: 'DELETE' }),

  bookmarks: () => request<{ bookmarks: Bookmark[] }>('/api/sidebar/bookmarks'),
  addBookmark: (label: string, path: string, icon = 'folder') =>
    request<{ bookmark: Bookmark }>('/api/sidebar/bookmarks', {
      method: 'POST',
      body: JSON.stringify({ label, path, icon }),
    }),
  reorderBookmarks: (ids: number[]) =>
    request<{ ok: boolean }>('/api/sidebar/bookmarks/reorder', {
      method: 'PUT',
      body: JSON.stringify({ ids }),
    }),
  deleteBookmark: (id: number) =>
    request<{ ok: boolean }>(`/api/sidebar/bookmarks/${id}`, { method: 'DELETE' }),

  listDir: (
    path: string | null,
    showHidden: boolean,
    sort: SortField,
    order: SortOrder,
    signal?: AbortSignal
  ) => {
    const params = new URLSearchParams();
    if (path) params.set('path', path);
    params.set('show_hidden', String(showHidden));
    params.set('sort', sort);
    params.set('order', order);
    return request<{
      current_path: string;
      root_id: string;
      breadcrumbs: Breadcrumb[];
      items: FileItem[];
      total: number;
    }>(`/api/fs/list?${params.toString()}`, { signal });
  },
  listDirForNode: (
    nodeId: number | null,
    path: string | null,
    showHidden: boolean,
    sort: SortField,
    order: SortOrder
  ) => {
    const params = new URLSearchParams();
    if (path) params.set('path', path);
    params.set('show_hidden', String(showHidden));
    params.set('sort', sort);
    params.set('order', order);
    const headers: Record<string, string> = nodeId !== null ? { 'X-Kova-Node': String(nodeId) } : {};
    return request<{
      current_path: string;
      root_id: string;
      breadcrumbs: Breadcrumb[];
      items: FileItem[];
      total: number;
    }>(`/api/fs/list?${params.toString()}`, { headers });
  },
  stat: (path: string, calcSize = false) =>
    request<{ item: FileItem }>(
      `/api/fs/stat?path=${encodeURIComponent(path)}&calc_size=${calcSize}`
    ),
  mkdir: (parent_path: string, name: string) =>
    request<{ item: FileItem }>('/api/fs/mkdir', {
      method: 'POST',
      body: JSON.stringify({ parent_path, name }),
    }),
  touch: (parent_path: string, name: string) =>
    request<{ item: FileItem }>('/api/fs/touch', {
      method: 'POST',
      body: JSON.stringify({ parent_path, name }),
    }),
  rename: (path: string, new_name: string) =>
    request<{ item: FileItem }>('/api/fs/rename', {
      method: 'POST',
      body: JSON.stringify({ path, new_name }),
    }),
  copy: (sources: string[], destination: string, conflict: 'rename' | 'overwrite' | 'skip' = 'rename') =>
    request<{ ok: boolean; background: boolean; task_id?: string }>('/api/fs/copy', {
      method: 'POST',
      body: JSON.stringify({ sources, destination, conflict }),
    }),
  move: (sources: string[], destination: string, conflict: 'rename' | 'overwrite' | 'skip' = 'rename') =>
    request<{ ok: boolean; paths: string[] }>('/api/fs/move', {
      method: 'POST',
      body: JSON.stringify({ sources, destination, conflict }),
    }),
  remove: (paths: string[], permanent = false) =>
    request<{ ok: boolean; deleted: string[]; trashed?: boolean; trash_items?: TrashItem[] }>('/api/fs/delete', {
      method: 'POST',
      body: JSON.stringify({ paths, permanent }),
    }),
  readContent: (path: string, force = false) =>
    request<{
      path: string;
      name: string;
      size: number;
      too_large: boolean;
      max_bytes?: number;
      read_only: boolean;
      content: string;
    }>(`/api/fs/content?path=${encodeURIComponent(path)}&force=${force}`),
  saveContent: (path: string, content: string) =>
    request<{ ok: boolean; item: FileItem }>('/api/fs/content', {
      method: 'PUT',
      body: JSON.stringify({ path, content }),
    }),
  listRevisions: (path: string) =>
    request<{ revisions: FileRevision[] }>(`/api/fs/revisions?path=${encodeURIComponent(path)}`),
  getRevision: (revId: number) =>
    request<{ id: number; path: string; size: number; username: string; created_at: string; content: string }>(
      `/api/fs/revisions/${revId}`
    ),
  restoreRevision: (revId: number) =>
    request<{ ok: boolean; item: FileItem; content: string }>(`/api/fs/revisions/${revId}/restore`, {
      method: 'POST',
    }),
  compress: (paths: string[], destination_name: string, format: 'zip' | 'tar.gz' = 'zip') =>
    request<{ ok: boolean; task_id: string; output_path: string }>('/api/fs/compress', {
      method: 'POST',
      body: JSON.stringify({ paths, destination_name, format }),
    }),
  extract: (path: string, destination_dir: string) =>
    request<{ ok: boolean; task_id: string }>('/api/fs/extract', {
      method: 'POST',
      body: JSON.stringify({ path, destination_dir }),
    }),
  chmod: (path: string, mode_octal: string, recursive = false) =>
    request<{ ok: boolean; item: FileItem }>('/api/fs/chmod', {
      method: 'POST',
      body: JSON.stringify({ path, mode_octal, recursive }),
    }),
  chown: (path: string, owner: string | null, group: string | null, recursive = false) =>
    request<{ ok: boolean; item: FileItem }>('/api/fs/chown', {
      method: 'POST',
      body: JSON.stringify({ path, owner, group, recursive }),
    }),
  createSymlink: (parent_path: string, name: string, target_path: string) =>
    request<{ ok: boolean; item: FileItem }>('/api/fs/symlink', {
      method: 'POST',
      body: JSON.stringify({ parent_path, name, target_path }),
    }),
  diskUsage: (path: string, depth = 1, refresh = false) =>
    request<DiskUsageResponse>(
      `/api/fs/disk-usage?path=${encodeURIComponent(path)}&depth=${depth}&refresh=${refresh}`
    ),
  startDiskUsageScan: (path: string, refresh = false) =>
    request<{ cached: boolean; task_id: string | null; result: DiskUsageResponse | null }>(
      '/api/fs/disk-usage/scan',
      {
        method: 'POST',
        body: JSON.stringify({ path, refresh }),
      }
    ),
  checksum: (path: string, algo: 'sha256' | 'md5' | 'sha1' = 'sha256') =>
    request<{ path: string; name: string; algo: string; hash: string; size: number }>(
      `/api/fs/checksum?path=${encodeURIComponent(path)}&algo=${algo}`
    ),
  findDuplicates: (path: string, min_size = 1024) =>
    request<{ ok: boolean; task_id: string }>('/api/fs/duplicates', {
      method: 'POST',
      body: JSON.stringify({ path, min_size }),
    }),
  search: (path: string, q: string, filters?: SearchFilters) => {
    const params = new URLSearchParams({ path, q, limit: '100' });
    if (filters?.ext) params.set('ext', filters.ext);
    if (filters?.minSize != null) params.set('min_size', String(filters.minSize));
    if (filters?.maxSize != null) params.set('max_size', String(filters.maxSize));
    if (filters?.modifiedAfter != null) params.set('modified_after', String(filters.modifiedAfter));
    if (filters?.modifiedBefore != null) params.set('modified_before', String(filters.modifiedBefore));
    if (filters?.contentSearch) params.set('content_search', 'true');
    return request<{ items: FileItem[]; truncated: boolean; source?: string }>(`/api/fs/search?${params.toString()}`);
  },
  reindexSearch: (path?: string) => {
    const sp = path ? `?path=${encodeURIComponent(path)}` : '';
    return request<{ ok: boolean; task_id: string }>(`/api/fs/search/reindex${sp}`, { method: 'POST' });
  },
  searchIndexStatus: () =>
    request<{ indexed: boolean; file_count: number; indexed_at: string | null; root_path: string | null }>(
      '/api/fs/search/index-status'
    ),
  archiveList: (path: string) =>
    request<{ path: string; name: string; entries: ArchiveEntry[] }>(
      `/api/fs/archive/list?path=${encodeURIComponent(path)}`
    ),
  archiveDownloadEntryUrl: (path: string, entry: string) =>
    appendNodeParam(
      `/api/fs/archive/download-entry?path=${encodeURIComponent(path)}&entry=${encodeURIComponent(entry)}`
    ),
  remoteDownload: (url: string, destination: string, filename?: string) =>
    request<{ ok: boolean; task_id: string; target_path: string }>('/api/fs/remote-download', {
      method: 'POST',
      body: JSON.stringify({ url, destination, filename: filename || undefined }),
    }),
  listSubtitles: (path: string) =>
    request<{ subtitles: { name: string; path: string }[] }>(
      `/api/fs/subtitles?path=${encodeURIComponent(path)}`
    ),
  subtitleTrackUrl: (path: string, offset = 0) =>
    appendNodeParam(`/api/fs/subtitle-track?path=${encodeURIComponent(path)}&offset=${offset.toFixed(3)}`),
  mediaProbe: (path: string) =>
    request<MediaProbeResponse>(`/api/media/probe?path=${encodeURIComponent(path)}`),
  mediaStreamUrl: (path: string, audioIndex = 0, start = 0, transcodeVideo = false) =>
    appendNodeParam(
      `/api/media/stream?path=${encodeURIComponent(path)}&audio_index=${audioIndex}&start=${start.toFixed(3)}&transcode_video=${transcodeVideo}`
    ),
  mediaSubtitleUrl: (path: string, streamIndex: number, offset = 0) =>
    appendNodeParam(
      `/api/media/subtitle?path=${encodeURIComponent(path)}&stream_index=${streamIndex}&offset=${offset.toFixed(3)}`
    ),
  tree: (path: string) =>
    request<{ path: string; folders: { name: string; path: string }[] }>(
      `/api/fs/tree?path=${encodeURIComponent(path)}`
    ),
  downloadUrl: (path: string, inline = false, nodeIdOverride?: number | null) => {
    const base = `/api/fs/download?path=${encodeURIComponent(path)}&inline=${inline}`;
    if (nodeIdOverride !== undefined) {
      return nodeIdOverride !== null ? `${base}&node=${nodeIdOverride}` : base;
    }
    return appendNodeParam(base);
  },
  thumbnailUrl: (path: string) =>
    appendNodeParam(`/api/fs/thumbnail?path=${encodeURIComponent(path)}`),

  downloadZipBlob: async (paths: string[]) => {
    const res = await fetch('/api/fs/download-zip', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...nodeHeaders() },
      body: JSON.stringify({ paths }),
    });
    if (!res.ok) throw new ApiError('No se pudo generar el archivo ZIP', res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = paths.length === 1 ? `${paths[0].split(/[\\/]/).pop() || 'carpeta'}.zip` : 'archivos.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  uploadFile: (
    destination: string,
    file: File,
    relativePath: string | null,
    onProgress: (loaded: number, total: number, speedBps: number) => void
  ): { promise: Promise<{ ok: boolean; size: number; item: FileItem }>; cancel: () => void } => {
    const xhr = new XMLHttpRequest();
    let lastTime = Date.now();
    let lastLoaded = 0;

    const promise = new Promise<{ ok: boolean; size: number; item: FileItem }>((resolve, reject) => {
      xhr.open('POST', '/api/fs/upload', true);
      xhr.withCredentials = true;
      if (activeNodeId !== null) {
        xhr.setRequestHeader('X-Kova-Node', String(activeNodeId));
      }

      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable) return;
        const now = Date.now();
        const dt = (now - lastTime) / 1000;
        const speed = dt > 0.15 ? (ev.loaded - lastLoaded) / dt : 0;
        if (dt > 0.15) {
          lastTime = now;
          lastLoaded = ev.loaded;
        }
        onProgress(ev.loaded, ev.total, speed);
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new ApiError(tStatic('Respuesta inválida del servidor'), xhr.status));
          }
        } else {
          let detail = `Error ${xhr.status}`;
          try {
            detail = JSON.parse(xhr.responseText).detail || detail;
          } catch {
          }
          reject(new ApiError(detail, xhr.status));
        }
      };

      xhr.onerror = () => reject(new ApiError('Error de red durante la subida', 0));
      xhr.onabort = () => reject(new ApiError('Subida cancelada', -1));

      const form = new FormData();
      form.append('destination', destination);
      if (relativePath) form.append('relative_path', relativePath);
      form.append('file', file);
      xhr.send(form);
    });

    return { promise, cancel: () => xhr.abort() };
  },

  uploadFileResumable: (
    destination: string,
    file: File,
    relativePath: string | null,
    onProgress: (loaded: number, total: number, speedBps: number) => void,
    chunkSize = 5 * 1024 * 1024
  ): { promise: Promise<{ ok: boolean; size: number; path: string }>; cancel: () => void } => {
    const controller = new AbortController();
    let cancelled = false;
    let activeUploadId: string | null = null;
    const resumeKey = `kova_upload_${destination}_${file.name}_${file.size}_${file.lastModified}`;

    const promise = (async () => {
      const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
      let uploadedChunks = new Set<number>();

      try {
        const savedId = localStorage.getItem(resumeKey);
        if (savedId) {
          const stRes = await fetch(`/api/fs/upload/${encodeURIComponent(savedId)}/status`, {
            credentials: 'include',
            headers: nodeHeaders(),
            signal: controller.signal,
          });
          if (stRes.ok) {
            const stData = (await stRes.json()) as { uploaded_chunks: number[] };
            activeUploadId = savedId;
            uploadedChunks = new Set(stData.uploaded_chunks || []);
          } else {
            localStorage.removeItem(resumeKey);
          }
        }
      } catch {
      }

      if (!activeUploadId) {
        const initRes = await request<{ ok: boolean; upload_id: string }>('/api/fs/upload/init', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            destination,
            filename: file.name,
            relative_path: relativePath || undefined,
            total_size: file.size,
            total_chunks: totalChunks,
            chunk_size: chunkSize,
          }),
        });
        activeUploadId = initRes.upload_id;
        try {
          localStorage.setItem(resumeKey, activeUploadId);
        } catch {
        }
      }

      let completedBytes = 0;
      for (const idx of uploadedChunks) {
        const start = idx * chunkSize;
        completedBytes += Math.min(chunkSize, file.size - start);
      }
      onProgress(completedBytes, file.size, 0);

      for (let idx = 0; idx < totalChunks; idx += 1) {
        if (cancelled) throw new ApiError('Subida cancelada', -1);
        if (uploadedChunks.has(idx)) continue;

        const start = idx * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const blob = file.slice(start, end);

        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (cancelled) throw new ApiError('Subida cancelada', -1);
          const t0 = Date.now();
          try {
            const res = await fetch(
              `/api/fs/upload/${encodeURIComponent(activeUploadId)}/chunk?index=${idx}`,
              {
                method: 'PUT',
                credentials: 'include',
                headers: nodeHeaders(),
                body: blob,
                signal: controller.signal,
              }
            );
            if (!res.ok) {
              throw new ApiError(`Error ${res.status} al subir parte ${idx + 1}`, res.status);
            }
            const dt = Math.max(0.05, (Date.now() - t0) / 1000);
            completedBytes += blob.size;
            onProgress(completedBytes, file.size, blob.size / dt);
            lastErr = null;
            break;
          } catch (err) {
            if (cancelled) throw new ApiError('Subida cancelada', -1);
            lastErr = err;
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          }
        }
        if (lastErr) throw lastErr;
      }

      const done = await request<{ ok: boolean; path: string; size: number }>(
        `/api/fs/upload/${encodeURIComponent(activeUploadId)}/complete`,
        { method: 'POST', signal: controller.signal }
      );
      try {
        localStorage.removeItem(resumeKey);
      } catch {
      }
      return done;
    })();

    return {
      promise,
      cancel: () => {
        cancelled = true;
        controller.abort();
        if (activeUploadId) {
          void fetch(`/api/fs/upload/${encodeURIComponent(activeUploadId)}`, {
            method: 'DELETE',
            credentials: 'include',
            headers: nodeHeaders(),
          }).catch(() => undefined);
          try {
            localStorage.removeItem(resumeKey);
          } catch {
          }
        }
      },
    };
  },

  listShares: () => request<{ shares: ShareRecord[] }>('/api/shares'),
  createShare: (payload: {
    path: string;
    name?: string;
    password?: string;
    expires_hours?: number | null;
    max_downloads?: number | null;
    mode?: 'download' | 'upload';
    max_upload_mb?: number | null;
  }) =>
    request<{ share: ShareRecord }>('/api/shares', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteShare: (id: number) => request<{ ok: boolean }>(`/api/shares/${id}`, { method: 'DELETE' }),
  smbStatus: () =>
    request<{
      smbd_available: boolean;
      smbd_path: string | null;
      primary_ip: string;
      access_urls: string[];
      smb_shares: SmbShareRecord[];
    }>('/api/shares/smb/status'),
  smbGenerate: (name: string, path: string, read_only: boolean, guest_ok = true) =>
    request<{
      name: string;
      path: string;
      host_path?: string;
      read_only: boolean;
      guest_ok?: boolean;
      auto_applied?: boolean;
      smb_conf_path?: string | null;
      reloaded?: boolean;
      smb_conf: string;
      setup_command: string;
      windows_url: string;
      unix_url: string;
    }>('/api/shares/smb/generate', {
      method: 'POST',
      body: JSON.stringify({ name, path, read_only, guest_ok }),
    }),
  deleteSmbShare: (id: number) =>
    request<{ ok: boolean }>(`/api/shares/smb/${id}`, { method: 'DELETE' }),

  listTrash: () =>
    request<{ items: TrashItem[]; total_size: number; retention_days: number }>('/api/trash'),
  restoreTrash: (ids: string[]) =>
    request<{ ok: boolean; restored: { id: string; restored_path: string }[] }>('/api/trash/restore', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  emptyTrash: () =>
    request<{ ok: boolean; deleted_count: number }>('/api/trash/empty', { method: 'POST' }),
  deleteTrashItem: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/trash/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listUsers: () => request<{ users: UserRecord[] }>('/api/users'),
  createUser: (payload: {
    username: string;
    password: string;
    role: 'admin' | 'editor' | 'viewer';
    allowed_paths: string[];
    allowed_nodes?: number[];
    is_active?: boolean;
  }) =>
    request<{ ok: boolean; user: UserRecord }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: number,
    payload: {
      role?: 'admin' | 'editor' | 'viewer';
      allowed_paths?: string[];
      allowed_nodes?: number[];
      is_active?: boolean;
      password?: string;
    }
  ) =>
    request<{ ok: boolean; user: UserRecord }>(`/api/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: number) =>
    request<{ ok: boolean }>(`/api/users/${id}`, { method: 'DELETE' }),
  listAuditLogs: (params?: { action?: string; q?: string; limit?: number }) => {
    const sp = new URLSearchParams();
    if (params?.action) sp.set('action', params.action);
    if (params?.q) sp.set('q', params.q);
    if (params?.limit) sp.set('limit', String(params.limit));
    return request<{ logs: AuditLogRecord[] }>(`/api/audit?${sp.toString()}`);
  },
  auditExportUrl: () => '/api/audit/export',

  listBackups: () => request<{ jobs: BackupJobRecord[] }>('/api/backups'),
  createBackup: (payload: {
    name: string;
    source_path: string;
    destination_path: string;
    schedule: 'daily' | 'weekly';
    dest_node_id?: number | null;
  }) =>
    request<{ ok: boolean; job: BackupJobRecord }>('/api/backups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runBackup: (id: number) =>
    request<{ ok: boolean; destination: string }>(`/api/backups/${id}/run`, { method: 'POST' }),
  deleteBackup: (id: number) =>
    request<{ ok: boolean }>(`/api/backups/${id}`, { method: 'DELETE' }),
  getNotificationSettings: () =>
    request<{ webhook_url: string; low_disk_alert: boolean; backup_alert: boolean }>(
      '/api/notifications/settings'
    ),
  saveNotificationSettings: (payload: {
    webhook_url: string;
    low_disk_alert: boolean;
    backup_alert: boolean;
  }) =>
    request<{ ok: boolean }>('/api/notifications/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testNotification: () =>
    request<{ ok: boolean }>('/api/notifications/test', { method: 'POST' }),

  getTask: (taskId: string) =>
    request<{ task: TaskRecord }>(`/api/tasks/${encodeURIComponent(taskId)}`),
  cancelTask: (taskId: string) =>
    request<{ task: unknown }>(`/api/tasks/${taskId}/cancel`, { method: 'POST' }),

  batchRename: (items: { path: string; new_name: string }[]) =>
    request<{ ok: boolean; renamed: { from: string; to: string; name: string }[] }>(
      '/api/fs/batch-rename',
      {
        method: 'POST',
        body: JSON.stringify({ items }),
      }
    ),
  officePreview: (path: string) =>
    request<OfficePreviewResponse>(
      `/api/fs/office-preview?path=${encodeURIComponent(path)}`
    ),

  listSshProfiles: () => request<{ profiles: SshProfile[] }>('/api/ssh/profiles'),
  createSshProfile: (payload: {
    name: string;
    host: string;
    port: number;
    username: string;
    remote_path: string;
  }) =>
    request<{ ok: boolean; profile: SshProfile }>('/api/ssh/profiles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteSshProfile: (id: number) =>
    request<{ ok: boolean }>(`/api/ssh/profiles/${id}`, { method: 'DELETE' }),

  listPasskeys: () => request<{ passkeys: PasskeyRecord[] }>('/api/auth/passkeys'),
  passkeyRegisterOptions: (name: string) =>
    request<{ challenge_id: string; name: string; options: Record<string, unknown> }>(
      '/api/auth/passkeys/register/options',
      { method: 'POST', body: JSON.stringify({ name }) }
    ),
  passkeyRegisterVerify: (challenge_id: string, name: string, credential: Record<string, unknown>) =>
    request<{ ok: boolean; passkey: PasskeyRecord }>('/api/auth/passkeys/register/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge_id, name, credential }),
    }),
  deletePasskey: (id: number) =>
    request<{ ok: boolean }>(`/api/auth/passkeys/${id}`, { method: 'DELETE' }),
  passkeyLoginOptions: (username?: string) =>
    request<{ challenge_id: string; options: Record<string, unknown> }>(
      '/api/auth/passkeys/login/options',
      { method: 'POST', body: JSON.stringify({ username: username || null }) }
    ),
  passkeyLoginVerify: (challenge_id: string, credential: Record<string, unknown>) =>
    request<{ ok: boolean; user: { id: number; username: string; role: string } }>(
      '/api/auth/passkeys/login/verify',
      { method: 'POST', body: JSON.stringify({ challenge_id, credential }) }
    ),
  elevatePasskeyOptions: () =>
    request<{ challenge_id: string; options: Record<string, unknown> }>(
      '/api/auth/passkeys/elevate/options',
      { method: 'POST' }
    ),
  elevatePasskeyVerify: (challenge_id: string, credential: Record<string, unknown>) =>
    request<{ ok: boolean; elevated: boolean; elevated_until: number | null; ttl_minutes: number }>(
      '/api/auth/passkeys/elevate/verify',
      { method: 'POST', body: JSON.stringify({ challenge_id, credential }) }
    ),

  adminResetUser2FA: (userId: number) =>
    request<{ ok: boolean }>(`/api/users/${userId}/reset-2fa`, { method: 'POST' }),
  adminDeleteUserPasskeys: (userId: number) =>
    request<{ ok: boolean; removed: number }>(`/api/users/${userId}/passkeys`, { method: 'DELETE' }),

  listNodes: () => request<{ nodes: NodeRecord[] }>('/api/nodes'),
  createNode: (payload: { name: string; url: string; token?: string }) =>
    request<{ node: NodeRecord; token: string; docker_compose: string; env_file: string }>('/api/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNode: (id: number, payload: { name: string; url: string; token?: string }) =>
    request<{ node: NodeRecord; token: string; docker_compose: string; env_file: string }>(`/api/nodes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteNode: (id: number) =>
    request<{ ok: boolean }>(`/api/nodes/${id}`, { method: 'DELETE' }),
  testNode: (id: number) =>
    request<NodeTestResult>(`/api/nodes/${id}/test`, { method: 'POST' }),
  getNodeCompose: (id: number) =>
    request<{
      id: number;
      name: string;
      url: string;
      token: string;
      docker_compose: string;
      env_file: string;
    }>(`/api/nodes/${id}/compose`),
  transferBetweenNodes: (payload: {
    source_node_id: number | null;
    source_paths: string[];
    dest_node_id: number | null;
    dest_dir: string;
    mode: 'copy' | 'move';
  }) =>
    request<{ ok: boolean; task_id: string }>('/api/nodes/transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
