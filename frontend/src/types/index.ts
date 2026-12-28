export interface AuthUser {
  id: number;
  username: string;
  role?: 'admin' | 'editor' | 'viewer';
  totp_enabled?: boolean;
}

export interface UserRecord {
  id: number;
  username: string;
  role: 'admin' | 'editor' | 'viewer';
  home_root: string | null;
  allowed_paths: string[];
  allowed_nodes?: number[];
  is_active: boolean;
  totp_enabled: boolean;
  passkey_count?: number;
  created_at: string;
}

export interface PasskeyRecord {
  id: number;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export interface SessionRecord {
  id: string;
  user_agent: string;
  ip: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface AuditLogRecord {
  id: number;
  timestamp: string;
  user_id: number | null;
  username: string | null;
  ip: string | null;
  action: string;
  target_path: string | null;
  details: string | null;
}

export interface ArchiveEntry {
  name: string;
  size: number;
  is_dir: boolean;
}

export interface BackupJobRecord {
  id: number;
  name: string;
  source_path: string;
  destination_path: string;
  schedule: 'daily' | 'weekly';
  enabled: number;
  last_run_at: string | null;
  last_status: string | null;
  dest_node_id?: number | null;
  created_at: string;
}

export interface SearchFilters {
  ext?: string;
  minSize?: number | null;
  maxSize?: number | null;
  modifiedAfter?: number | null;
  modifiedBefore?: number | null;
  contentSearch?: boolean;
}

export interface MediaAudioTrack {
  index: number;
  stream_index: number;
  codec: string;
  channels: number;
  language: string;
  title: string;
  compatible: boolean;
}

export interface MediaSubtitleTrack {
  id: string;
  source: 'embedded' | 'external' | 'local';
  name: string;
  path: string | null;
  stream_index: number | null;
  language: string;
  title: string;
  codec: string;
}

export interface MediaProbeResponse {
  ffmpeg_available: boolean;
  duration: number;
  video_codec: string | null;
  video_copy_ok: boolean;
  needs_transcode: boolean;
  audio_tracks: MediaAudioTrack[];
  subtitle_tracks: MediaSubtitleTrack[];
}

export interface AuthStatus {
  auth_enabled: boolean;
  setup_required: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  elevation_required?: boolean;
  elevated?: boolean;
  elevated_until?: number | null;
  elevation_ttl_minutes?: number;
}

export interface Bookmark {
  id: number;
  label: string;
  path: string;
  icon: string;
  position: number;
  is_system: number;
}

export interface DriveInfo {
  label: string;
  path: string;
  device: string;
  fstype: string;
  read_only?: boolean;
  total_bytes: number;
  used_bytes: number;
  free_bytes: number;
  percent: number;
}

export interface LocationInfo {
  id: number;
  label: string;
  path: string;
  created_at?: string;
  exists: boolean;
  total_bytes?: number;
  used_bytes?: number;
  free_bytes?: number;
  percent?: number;
}

export interface SystemInfo {
  app_name: string;
  version: string;
  hostname: string;
  os: string;
  port: number;
  root_dir: string;
  auth_enabled: boolean;
  terminal_enabled?: boolean;
  webdav_enabled?: boolean;
  docker_enabled?: boolean;
  max_edit_file_mb: number;
  local_ips: { interface: string; ip: string; kind: string }[];
  public_urls: string[];
  access_urls: string[];
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  release_url: string;
  published_at: string | null;
  checked: boolean;
  error?: string | null;
}

export interface Breadcrumb {
  name: string;
  path: string;
}

export interface FileItem {
  name: string;
  path: string;
  is_dir: boolean;
  is_symlink: boolean;
  symlink_target?: string | null;
  symlink_broken?: boolean;
  size: number;
  mtime: number;
  mode: string;
  mode_octal: string;
  owner: string;
  group?: string;
  uid?: number;
  gid?: number;
  can_chown?: boolean;
  mime_type: string;
  is_editable: boolean;
  has_thumbnail: boolean;
  is_archive: boolean;
  recursive_size?: number;
  file_count?: number;
  dir_count?: number;
}

export interface TrashItem {
  id: string;
  name: string;
  original_path: string;
  trash_path: string;
  deleted_at: string;
  size: number;
  is_dir: boolean;
}

export interface DiskUsageEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  allocated_size?: number;
  file_count: number;
  dir_count: number;
  percent: number;
}

export interface DiskUsageResponse {
  path: string;
  total_size: number;
  total_allocated_size?: number;
  disk_total: number;
  disk_used: number;
  disk_free: number;
  breadcrumbs: Breadcrumb[];
  entries: DiskUsageEntry[];
  excluded_count: number;
  scanning?: boolean;
  cancelled?: boolean;
  current_entry?: string;
  scanned_entries?: number;
  total_entries?: number;
  scanned_files?: number;
  scanned_dirs?: number;
  elapsed_ms?: number;
}

export interface DuplicateFileEntry {
  name: string;
  path: string;
  mtime: number;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  wasted_bytes: number;
  files: DuplicateFileEntry[];
}

export interface DuplicatesResult {
  base_path: string;
  groups: DuplicateGroup[];
  total_groups: number;
  total_duplicate_files: number;
  total_wasted_bytes: number;
}

export interface TaskRecord {
  id: string;
  type: string;
  label: string;
  progress: number;
  processed_bytes: number;
  total_bytes: number;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  error: string | null;
  result: Record<string, unknown> | null;
}

export interface ClipboardState {
  mode: 'copy' | 'cut';
  paths: string[];
}

export interface TransferItem {
  id: string;
  type: 'upload' | 'download' | 'copy' | 'compress' | 'extract' | 'duplicates';
  label: string;
  progress: number;
  processedBytes: number;
  totalBytes: number;
  speedBps?: number;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  error?: string | null;
  cancelFn?: () => void;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'error';
  text: string;
  action?: ToastAction;
}

export interface ShareRecord {
  id: number;
  token: string;
  path: string;
  name: string;
  is_dir: boolean;
  mode?: 'download' | 'upload';
  max_upload_mb?: number | null;
  has_password: boolean;
  expires_at: string | null;
  max_downloads: number | null;
  download_count: number;
  created_at: string;
}

export interface SmbShareRecord {
  id: number;
  name: string;
  path: string;
  read_only: number;
  created_at: string;
  windows_url?: string;
  unix_url?: string;
}

export interface OfficePreviewSheet {
  name: string;
  rows: string[][];
}

export interface OfficePreviewBlock {
  type: 'paragraph' | 'table';
  text?: string;
  rows?: string[][];
}

export interface OfficePreviewResponse {
  kind: 'sheet' | 'docx';
  name: string;
  sheets?: OfficePreviewSheet[];
  blocks?: OfficePreviewBlock[];
}

export interface SshProfile {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string;
  remote_path: string;
  created_at: string;
}

export interface NodeRecord {
  id: number;
  name: string;
  url: string;
  enabled: boolean;
  created_at: string;
}

export interface NodeTestResult {
  ok: boolean;
  version?: string;
  hostname?: string;
  platform?: string;
  latency_ms?: number;
  error?: string;
}

export interface SystemMetrics {
  timestamp: number;
  hostname: string;
  uptime_seconds: number;
  cpu_percent: number;
  cpu_count: number;
  cpu_per_core: number[];
  load_avg: number[];
  memory: { total: number; used: number; available: number; percent: number };
  swap: { total: number; used: number; percent: number };
  network: { bytes_sent: number; bytes_recv: number };
  disk_io: { read_bytes: number; write_bytes: number } | null;
  temperatures: { label: string; current: number; high: number | null }[];
}

export interface FileRevision {
  id: number;
  size: number;
  username: string;
  created_at: string;
}

export interface TagSummary {
  tag: string;
  color: string;
  count: number;
}

export interface SmartDisk {
  device: string;
  model: string;
  passed: boolean | null;
  temperature: number | null;
  power_on_hours: number | null;
}

export interface SmartStatus {
  available: boolean;
  disks: SmartDisk[];
}

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string[];
}

export type ActiveView = 'explorer' | 'trash' | 'shares' | 'disk-usage' | 'duplicates' | 'monitor' | 'docker';
export type ViewMode = 'grid' | 'list';
export type SortField = 'name' | 'date' | 'size' | 'type';
export type SortOrder = 'asc' | 'desc';
