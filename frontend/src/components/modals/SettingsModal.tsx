import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowRight,
  Bell,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  HardDrive,
  Info,
  KeyRound,
  LogOut,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Sun,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../../api/client';
import { useI18n } from '../../i18n';
import { useStore } from '../../store/useStore';
import type { AuditLogRecord, BackupJobRecord, NodeRecord, NodeTestResult, PasskeyRecord, SessionRecord, UpdateCheckResult, UserRecord } from '../../types';
import { createPasskeyCredential, isWebAuthnSupported } from '../../utils/webauthn';
import { ModalShell } from './ModalShell';

interface SettingsModalProps {
  onClose: () => void;
  onLoggedOut: () => void;
}

type TabKey = 'general' | 'users' | 'audit' | '2fa' | 'backups' | 'servers' | 'about';

export const SettingsModal: React.FC<SettingsModalProps> = ({ onClose, onLoggedOut }) => {
  const {
    darkMode,
    setDarkMode,
    singleClickOpen,
    setSingleClickOpen,
    showHidden,
    setShowHidden,
    authEnabled,
    user,
    drives,
    bookmarks,
    locations,
    systemInfo,
    refreshNodes,
    addToast,
  } = useStore();

  const [tab, setTab] = useState<TabKey>('general');
  const { lang, setLang, t } = useI18n();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  const [users, setUsers] = useState<UserRecord[]>([]);
  const [newUserName, setNewUserName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'admin' | 'editor' | 'viewer'>('editor');
  const [newUserPaths, setNewUserPaths] = useState<string[]>([]);
  const [newUserNodes, setNewUserNodes] = useState<number[]>([]);
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [editRole, setEditRole] = useState<'admin' | 'editor' | 'viewer'>('editor');
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState('');
  const [editPaths, setEditPaths] = useState<string[]>([]);
  const [editNodes, setEditNodes] = useState<number[]>([]);

  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [auditQuery, setAuditQuery] = useState('');

  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyRecord[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [passkeyName, setPasskeyName] = useState('');
  const [addingPasskey, setAddingPasskey] = useState(false);
  const webauthnOk = isWebAuthnSupported();

  const [backups, setBackups] = useState<BackupJobRecord[]>([]);
  const [bkName, setBkName] = useState('');
  const [bkSrc, setBkSrc] = useState(systemInfo?.root_dir || '');
  const [bkDst, setBkDst] = useState('');
  const [bkSchedule, setBkSchedule] = useState<'daily' | 'weekly'>('daily');
  const [bkDestNodeId, setBkDestNodeId] = useState<string>('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [lowDiskAlert, setLowDiskAlert] = useState(true);
  const [backupAlert, setBackupAlert] = useState(true);

  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [copiedUpdateCmd, setCopiedUpdateCmd] = useState(false);

  const [nodes, setNodes] = useState<NodeRecord[]>([]);
  const [nodeName, setNodeName] = useState('');
  const [nodeUrl, setNodeUrl] = useState('');
  const [nodeTokenInput, setNodeTokenInput] = useState('');
  const [addingNode, setAddingNode] = useState(false);
  const [agentConfig, setAgentConfig] = useState<{
    nodeId: number;
    name: string;
    token: string;
    dockerCompose: string;
    envFile: string;
  } | null>(null);
  const [agentConfigFormat, setAgentConfigFormat] = useState<'compose' | 'env'>('compose');
  const [nodeTests, setNodeTests] = useState<Record<number, NodeTestResult | 'loading'>>({});
  const [copiedAgentBlock, setCopiedAgentBlock] = useState(false);
  const [copiedAgentToken, setCopiedAgentToken] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<number | null>(null);
  const [editNodeName, setEditNodeName] = useState('');
  const [editNodeUrl, setEditNodeUrl] = useState('');
  const [editNodeToken, setEditNodeToken] = useState('');
  const [savingNode, setSavingNode] = useState(false);

  const availableFolders = Array.from(
    new Map(
      [
        ...bookmarks.map((b) => [b.path, { label: b.label, path: b.path }] as const),
        ...drives.map((d) => [d.path, { label: d.label, path: d.path }] as const),
        ...locations.map((l) => [l.path, { label: l.label, path: l.path }] as const),
      ]
    ).values()
  );

  useEffect(() => {
    if (tab === 'users') {
      void api.listUsers().then((r) => setUsers(r.users)).catch(() => undefined);
      void api.listNodes().then((r) => setNodes(r.nodes)).catch(() => undefined);
    } else if (tab === 'audit') {
      void api.listAuditLogs({ q: auditQuery || undefined, limit: 50 }).then((r) => setAuditLogs(r.logs)).catch(() => undefined);
    } else if (tab === '2fa') {
      void api.listPasskeys().then((r) => setPasskeys(r.passkeys)).catch(() => undefined);
      void api.listSessions().then((r) => setSessions(r.sessions)).catch(() => undefined);
    } else if (tab === 'servers') {
      void api.listNodes().then((r) => setNodes(r.nodes)).catch(() => undefined);
    } else if (tab === 'backups') {
      void api.listBackups().then((r) => setBackups(r.jobs)).catch(() => undefined);
      void api.listNodes().then((r) => setNodes(r.nodes)).catch(() => undefined);
      void api.getNotificationSettings().then((r) => {
        setWebhookUrl(r.webhook_url);
        setLowDiskAlert(r.low_disk_alert);
        setBackupAlert(r.backup_alert);
      }).catch(() => undefined);
    } else if (tab === 'about' && updateInfo === null) {
      setCheckingUpdate(true);
      void api
        .checkUpdate(false)
        .then((r) => setUpdateInfo(r))
        .catch(() => undefined)
        .finally(() => setCheckingUpdate(false));
    }
  }, [tab]);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const r = await api.checkUpdate(true);
      setUpdateInfo(r);
    } catch {
      addToast('No se pudo comprobar actualizaciones', 'error');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleCopyUpdateCmd = () => {
    const cmd = 'docker compose pull && docker compose up -d';
    void navigator.clipboard?.writeText(cmd).then(() => {
      setCopiedUpdateCmd(true);
      addToast('Comando copiado', 'success');
      window.setTimeout(() => setCopiedUpdateCmd(false), 2000);
    });
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      addToast('La nueva contraseña y su confirmación no coinciden', 'error');
      return;
    }
    setSavingPw(true);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      addToast('Contraseña actualizada. Las demás sesiones fueron cerradas.', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo cambiar la contraseña', 'error');
    } finally {
      setSavingPw(false);
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
      onClose();
      onLoggedOut();
    } catch {
      addToast('Error al cerrar sesión', 'error');
    }
  };

  const toggleNewUserPath = (path: string) => {
    setNewUserPaths((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]));
  };

  const toggleNewUserNode = (id: number) => {
    setNewUserNodes((prev) => (prev.includes(id) ? prev.filter((n) => n !== id) : [...prev, id]));
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createUser({
        username: newUserName.trim(),
        password: newUserPassword,
        role: newUserRole,
        allowed_paths: newUserPaths,
        allowed_nodes: newUserNodes,
      });
      setNewUserName('');
      setNewUserPassword('');
      setNewUserPaths([]);
      setNewUserNodes([]);
      const r = await api.listUsers();
      setUsers(r.users);
      addToast('Usuario creado', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo crear el usuario', 'error');
    }
  };

  const handleSetup2FA = async () => {
    try {
      const r = await api.setup2FA();
      setTotpSecret(r.secret);
      setTotpUri(r.otpauth_uri);
      setRecoveryCodes([]);
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo iniciar 2FA', 'error');
    }
  };

  const handleEnable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api.enable2FA(totpCode.trim());
      setRecoveryCodes(r.recovery_codes);
      setTotpUri(null);
      setTotpCode('');
      addToast('2FA activado correctamente', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Código 2FA inválido', 'error');
    }
  };

  const handleDisable2FA = async () => {
    try {
      await api.disable2FA();
      setTotpUri(null);
      setTotpSecret(null);
      setRecoveryCodes([]);
      addToast('2FA desactivado', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo desactivar 2FA', 'error');
    }
  };

  const handleRegisterPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = passkeyName.trim() || 'Mi Passkey';
    setAddingPasskey(true);
    try {
      const opts = await api.passkeyRegisterOptions(label);
      const cred = await createPasskeyCredential(opts.options);
      await api.passkeyRegisterVerify(opts.challenge_id, label, cred);
      setPasskeyName('');
      const r = await api.listPasskeys();
      setPasskeys(r.passkeys);
      addToast('Passkey registrado correctamente', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo registrar el Passkey', 'error');
    } finally {
      setAddingPasskey(false);
    }
  };

  const handleDeleteMyPasskey = async (id: number) => {
    try {
      await api.deletePasskey(id);
      const r = await api.listPasskeys();
      setPasskeys(r.passkeys);
      addToast('Passkey eliminado', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo eliminar el Passkey', 'error');
    }
  };

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createBackup({
        name: bkName.trim(),
        source_path: bkSrc.trim(),
        destination_path: bkDst.trim(),
        schedule: bkSchedule,
        dest_node_id: bkDestNodeId ? Number(bkDestNodeId) : null,
      });
      setBkName('');
      setBkDst('');
      const r = await api.listBackups();
      setBackups(r.jobs);
      addToast('Backup programado', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'No se pudo crear el backup', 'error');
    }
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.saveNotificationSettings({
        webhook_url: webhookUrl,
        low_disk_alert: lowDiskAlert,
        backup_alert: backupAlert,
      });
      addToast('Notificaciones guardadas', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Error al guardar notificaciones', 'error');
    }
  };

  const isAdmin = !authEnabled || !user?.role || user.role === 'admin';

  const tabs: { key: TabKey; label: string; icon: React.ReactNode }[] = [
    { key: 'general', label: t('General'), icon: <Sun className="w-3.5 h-3.5" /> },
    ...(isAdmin
      ? [
          { key: 'users' as TabKey, label: t('Usuarios'), icon: <Users className="w-3.5 h-3.5" /> },
          { key: 'audit' as TabKey, label: t('Auditoría'), icon: <Shield className="w-3.5 h-3.5" /> },
        ]
      : []),
    ...(authEnabled
      ? [{ key: '2fa' as TabKey, label: t('Seguridad'), icon: <Shield className="w-3.5 h-3.5" /> }]
      : []),
    ...(isAdmin
      ? [
          { key: 'backups' as TabKey, label: t('Backups'), icon: <HardDrive className="w-3.5 h-3.5" /> },
          { key: 'servers' as TabKey, label: t('Servidores'), icon: <Server className="w-3.5 h-3.5" /> },
        ]
      : []),
    { key: 'about', label: t('Sobre'), icon: <Info className="w-3.5 h-3.5" /> },
  ];

  return (
    <ModalShell title={t('Ajustes')} onClose={onClose} maxWidth="max-w-3xl">
      <div className="flex flex-col h-[min(560px,calc(100dvh-7.5rem))]">
        <div className="shrink-0 flex items-center gap-1 border-b border-[var(--border-subtle)] overflow-x-auto no-scrollbar mb-4">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2.5 text-[12.5px] font-medium border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                tab === t.key
                  ? 'border-[var(--accent)] text-[var(--accent)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto pr-1">
        {tab === 'general' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] divide-y divide-[var(--border-subtle)] overflow-hidden">
              <div className="px-4 py-3 flex items-center justify-between gap-4">
                <div>
                  <p className="text-[13.5px] font-medium text-[var(--text-primary)]">{t('Apariencia')}</p>
                  <p className="text-[12px] text-[var(--text-secondary)]">{t('Selecciona el tema visual de la interfaz')}</p>
                </div>
                <div className="inline-flex items-center p-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0">
                  <button
                    type="button"
                    onClick={() => setDarkMode(false)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium transition-colors ${
                      !darkMode ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    {t('Claro')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDarkMode(true)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium transition-colors ${
                      darkMode ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    {t('Oscuro')}
                  </button>
                </div>
              </div>

              <div className="px-4 py-3 flex items-center justify-between gap-4">
                <div>
                  <p className="text-[13.5px] font-medium text-[var(--text-primary)]">{t('Idioma')}</p>
                  <p className="text-[12px] text-[var(--text-secondary)]">{t('Cambia el idioma de toda la aplicación')}</p>
                </div>
                <div className="inline-flex items-center p-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0">
                  <button
                    type="button"
                    onClick={() => setLang('es')}
                    className={`px-3 py-1 rounded-full text-[12px] font-medium transition-colors ${
                      lang === 'es' ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Español
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang('en')}
                    className={`px-3 py-1 rounded-full text-[12px] font-medium transition-colors ${
                      lang === 'en' ? 'bg-[var(--primary)] text-white' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    English
                  </button>
                </div>
              </div>

              <label className="px-4 py-3 flex items-center justify-between gap-4 cursor-pointer">
                <div>
                  <p className="text-[13.5px] font-medium text-[var(--text-primary)]">{t('Abrir con un solo clic')}</p>
                  <p className="text-[12px] text-[var(--text-secondary)]">{t('Abre carpetas y archivos sin necesitar doble clic')}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={singleClickOpen}
                  onClick={() => setSingleClickOpen(!singleClickOpen)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    singleClickOpen ? 'bg-[var(--primary)]' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      singleClickOpen ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </label>

              <label className="px-4 py-3 flex items-center justify-between gap-4 cursor-pointer">
                <div>
                  <p className="text-[13.5px] font-medium text-[var(--text-primary)]">{t('Mostrar archivos ocultos')}</p>
                  <p className="text-[12px] text-[var(--text-secondary)]">{t('Incluye entradas que comienzan con punto (.env, .gitignore)')}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showHidden}
                  onClick={() => setShowHidden(!showHidden)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    showHidden ? 'bg-[var(--primary)]' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      showHidden ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </label>
            </div>

            {authEnabled && (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-[var(--bg-active)] text-[var(--primary)] flex items-center justify-center font-semibold text-[15px] shrink-0 uppercase">
                    {(user?.username || 'A').slice(0, 1)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-semibold text-[var(--text-primary)] flex items-center gap-2 truncate">
                      <span className="truncate">{user?.username || 'admin'}</span>
                      <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-[var(--bg-active)] text-[var(--primary)]">
                        {user?.role || 'admin'}
                      </span>
                      {user?.totp_enabled && (
                        <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          2FA
                        </span>
                      )}
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {t('Sesión activa en este dispositivo')}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setTab('2fa')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-menu)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {t('Seguridad')}
                    <ArrowRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-red-200 dark:border-red-900/60 text-[12px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {t('Cerrar sesión')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-4">
            <form onSubmit={handleCreateUser} className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3">
              <p className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-[var(--accent)]" />
                {t('Añadir usuario')}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder={t('Usuario')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none"
                />
                <input
                  required
                  type="password"
                  minLength={4}
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  placeholder={t('Contraseña')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none"
                />
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as 'admin' | 'editor' | 'viewer')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none"
                >
                  <option value="viewer">{t('Solo lectura')}</option>
                  <option value="editor">{t('Editor')}</option>
                  <option value="admin">{t('Administrador')}</option>
                </select>
              </div>

              <div>
                <p className="text-[12px] text-[var(--text-secondary)] mb-1.5">
                  {t('Carpetas y discos que podrá ver este usuario:')}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  {availableFolders.map((f) => (
                    <label key={f.path} className="flex items-center gap-2 text-[12px] cursor-pointer truncate">
                      <input
                        type="checkbox"
                        checked={newUserPaths.includes(f.path)}
                        onChange={() => toggleNewUserPath(f.path)}
                        className="accent-[var(--primary)]"
                      />
                      <span className="truncate" title={f.path}>{f.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {nodes.length > 0 && (
                <div>
                  <p className="text-[12px] text-[var(--text-secondary)] mb-1.5">
                    {t('Servidores remotos permitidos:')}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    {nodes.map((n) => (
                      <label key={n.id} className="flex items-center gap-2 text-[12px] cursor-pointer truncate">
                        <input
                          type="checkbox"
                          checked={newUserNodes.includes(n.id)}
                          onChange={() => toggleNewUserNode(n.id)}
                          className="accent-[var(--primary)]"
                        />
                        <span className="truncate" title={n.url}>{n.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[var(--primary)] text-white text-[12.5px] font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('Crear usuario')}
                </button>
              </div>
            </form>

            <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)] overflow-hidden">
              {users.map((u) => (
                <div key={u.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[13px]">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--text-primary)] flex items-center flex-wrap gap-1.5">
                      <span>{u.username}</span>
                      <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[var(--bg-active)] text-[var(--primary)]">
                        {u.role}
                      </span>
                      {u.totp_enabled && (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          2FA
                        </span>
                      )}
                      {(u.passkey_count ?? 0) > 0 && (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                          Passkey ({u.passkey_count})
                        </span>
                      )}
                      {!u.is_active && (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300">
                          Inactivo
                        </span>
                      )}
                    </p>
                    <p className="text-[11.5px] text-[var(--text-secondary)] truncate">
                      {u.allowed_paths.length ? u.allowed_paths.join(', ') : t('Todas las rutas')}
                      {u.role !== 'admin' && (u.allowed_nodes?.length ?? 0) > 0 && (
                        <span>
                          {' · '}
                          {(u.allowed_nodes || [])
                            .map((id) => nodes.find((n) => n.id === id)?.name || `#${id}`)
                            .join(', ')}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title="Editar usuario"
                      onClick={() => {
                        setEditingUser(u);
                        setEditRole(u.role);
                        setEditActive(u.is_active);
                        setEditPassword('');
                        setEditPaths(u.allowed_paths);
                        setEditNodes(u.allowed_nodes || []);
                      }}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    {u.id !== user?.id && (
                      <button
                        type="button"
                        title="Eliminar usuario"
                        onClick={() => {
                          void api.deleteUser(u.id).then(async () => {
                            const r = await api.listUsers();
                            setUsers(r.users);
                            addToast('Usuario eliminado', 'success');
                          });
                        }}
                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {editingUser && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void api
                    .updateUser(editingUser.id, {
                      role: editRole,
                      is_active: editActive,
                      allowed_paths: editPaths,
                      allowed_nodes: editNodes,
                      ...(editPassword.trim() ? { password: editPassword.trim() } : {}),
                    })
                    .then(async () => {
                      const r = await api.listUsers();
                      setUsers(r.users);
                      setEditingUser(null);
                      addToast('Usuario actualizado', 'success');
                    })
                    .catch((err) =>
                      addToast(err instanceof Error ? err.message : 'Error al actualizar usuario', 'error')
                    );
                }}
                className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--primary)]/50 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                    Editar: {editingUser.username}
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Cancelar
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as 'admin' | 'editor' | 'viewer')}
                    className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none"
                  >
                    <option value="viewer">Solo lectura</option>
                    <option value="editor">Editor</option>
                    <option value="admin">Administrador</option>
                  </select>
                  <input
                    type="password"
                    minLength={4}
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder="Nueva clave (opcional)"
                    className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-[12.5px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editActive}
                    onChange={(e) => setEditActive(e.target.checked)}
                    className="accent-[var(--primary)]"
                  />
                  <span>Usuario activo</span>
                </label>
                <div>
                  <p className="text-[12px] text-[var(--text-secondary)] mb-1.5">
                    Carpetas y discos permitidos:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    {availableFolders.map((f) => (
                      <label key={f.path} className="flex items-center gap-2 text-[12px] cursor-pointer truncate">
                        <input
                          type="checkbox"
                          checked={editPaths.includes(f.path)}
                          onChange={() =>
                            setEditPaths((prev) =>
                              prev.includes(f.path) ? prev.filter((p) => p !== f.path) : [...prev, f.path]
                            )
                          }
                          className="accent-[var(--primary)]"
                        />
                        <span className="truncate" title={f.path}>{f.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                {nodes.length > 0 && (
                  <div>
                    <p className="text-[12px] text-[var(--text-secondary)] mb-1.5">
                      {t('Servidores remotos permitidos:')}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                      {nodes.map((n) => (
                        <label key={n.id} className="flex items-center gap-2 text-[12px] cursor-pointer truncate">
                          <input
                            type="checkbox"
                            checked={editNodes.includes(n.id)}
                            onChange={() =>
                              setEditNodes((prev) =>
                                prev.includes(n.id) ? prev.filter((id) => id !== n.id) : [...prev, n.id]
                              )
                            }
                            className="accent-[var(--primary)]"
                          />
                          <span className="truncate" title={n.url}>{n.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
                  <div className="flex flex-wrap items-center gap-2">
                    {editingUser.totp_enabled && (
                      <button
                        type="button"
                        onClick={() => {
                          void api
                            .adminResetUser2FA(editingUser.id)
                            .then(async () => {
                              const r = await api.listUsers();
                              setUsers(r.users);
                              setEditingUser({ ...editingUser, totp_enabled: false });
                              addToast(`2FA eliminado para ${editingUser.username}`, 'success');
                            })
                            .catch((err) =>
                              addToast(err instanceof Error ? err.message : 'No se pudo quitar 2FA', 'error')
                            );
                        }}
                        className="px-3 py-1 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-[12px] font-medium"
                      >
                        Quitar 2FA
                      </button>
                    )}
                    {(editingUser.passkey_count ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          void api
                            .adminDeleteUserPasskeys(editingUser.id)
                            .then(async () => {
                              const r = await api.listUsers();
                              setUsers(r.users);
                              setEditingUser({ ...editingUser, passkey_count: 0 });
                              addToast(`Passkeys eliminados para ${editingUser.username}`, 'success');
                            })
                            .catch((err) =>
                              addToast(err instanceof Error ? err.message : 'No se pudieron eliminar passkeys', 'error')
                            );
                        }}
                        className="px-3 py-1 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-[12px] font-medium"
                      >
                        Eliminar Passkeys ({editingUser.passkey_count})
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-[var(--primary)] text-white text-[12.5px] font-medium"
                  >
                    Guardar cambios
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {tab === 'audit' && (
          <div className="flex flex-col h-full gap-3">
            <div className="flex items-center gap-2 shrink-0">
              <input
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void api.listAuditLogs({ q: auditQuery || undefined, limit: 50 }).then((r) => setAuditLogs(r.logs));
                  }
                }}
                placeholder={t('Filtrar por usuario, ruta o IP...')}
                className="flex-1 px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[12.5px] outline-none"
              />
              <a
                href={api.auditExportUrl()}
                title={t('Descargar todo el historial en CSV')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-menu)] text-[12px] font-medium hover:bg-[var(--bg-hover)]"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </a>
            </div>
            <p className="text-[11.5px] text-[var(--text-secondary)] shrink-0">
              {t('Mostrando los últimos 50 registros. Descarga el CSV para obtener el historial completo.')}
            </p>
            <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] text-[12px]">
              {auditLogs.length === 0 ? (
                <p className="py-6 text-center text-[var(--text-secondary)]">{t('Sin registros todavía.')}</p>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--accent)]">{log.action}</span>{' '}
                      <span className="text-[var(--text-primary)]">{log.username || 'sistema'}</span>
                      {log.target_path && (
                        <p className="font-mono text-[11px] text-[var(--text-secondary)] truncate">{log.target_path}</p>
                      )}
                    </div>
                    <span className="text-[10.5px] text-[var(--text-secondary)] shrink-0">
                      {log.timestamp.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === '2fa' && (
          <div className="space-y-4 text-[13px]">
            <form
              onSubmit={handleChangePassword}
              className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] text-[var(--primary)] flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">{t('Contraseña de acceso')}</p>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    {t('Al actualizar tu clave, se cerrarán automáticamente las demás sesiones activas.')}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <div>
                  <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                    {t('Contraseña actual')}
                  </label>
                  <div className="relative">
                    <input
                      type={showCurrentPw ? 'text' : 'password'}
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder={t('Introduce tu contraseña actual')}
                      className="w-full pl-3.5 pr-10 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none focus:border-[var(--primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPw((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      aria-label={showCurrentPw ? t('Ocultar contraseña') : t('Mostrar contraseña')}
                    >
                      {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                      {t('Nueva contraseña')}
                    </label>
                    <div className="relative">
                      <input
                        type={showNewPw ? 'text' : 'password'}
                        required
                        minLength={4}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t('Mínimo 4 caracteres')}
                        className="w-full pl-3.5 pr-10 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none focus:border-[var(--primary)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPw((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        aria-label={showNewPw ? t('Ocultar contraseña') : t('Mostrar contraseña')}
                      >
                        {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-[var(--text-secondary)] mb-1">
                      {t('Confirmar contraseña')}
                    </label>
                    <input
                      type={showNewPw ? 'text' : 'password'}
                      required
                      minLength={4}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t('Repite la nueva clave')}
                      className="w-full px-3.5 py-2 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={savingPw}
                  className="px-4 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-60 text-white text-[12.5px] font-medium"
                >
                  {savingPw ? t('Guardando...') : t('Actualizar contraseña')}
                </button>
              </div>
            </form>

            <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] text-[var(--primary)] flex items-center justify-center shrink-0">
                    <Shield className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                      {t('Verificación en dos pasos (2FA / TOTP)')}
                    </p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {t('Compatible con Google Authenticator, Authy o 1Password.')}
                    </p>
                  </div>
                </div>
                <span
                  className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full shrink-0 ${
                    user?.totp_enabled
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {user?.totp_enabled ? t('Activado') : t('Desactivado')}
                </span>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSetup2FA()}
                  className="px-4 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-[12.5px] font-medium"
                >
                  {t('Configurar 2FA')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisable2FA()}
                  className="px-4 py-1.5 rounded-full border border-[var(--border-menu)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] text-[12.5px] font-medium"
                >
                  {t('Desactivar 2FA')}
                </button>
              </div>

              {totpUri && (
                <form onSubmit={handleEnable2FA} className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-col items-center gap-3">
                  <div className="p-3 bg-white rounded-xl">
                    <QRCodeSVG value={totpUri} size={150} />
                  </div>
                  <code className="text-[11px] font-mono text-[var(--text-secondary)]">{totpSecret}</code>
                  <div className="flex gap-2">
                    <input
                      required
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder={t('Código de 6 dígitos')}
                      className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] font-mono text-center w-40 outline-none"
                    />
                    <button type="submit" className="px-4 py-1.5 rounded-full bg-emerald-600 text-white font-medium">
                      {t('Activar')}
                    </button>
                  </div>
                </form>
              )}

              {recoveryCodes.length > 0 && (
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2">
                  <p className="font-semibold text-amber-800 dark:text-amber-200">
                    {t('Guarda estos códigos de recuperación (de un solo uso):')}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[12px]">
                    {recoveryCodes.map((c) => (
                      <span key={c} className="px-2 py-1 rounded bg-white/80 dark:bg-black/30 text-center">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] text-[var(--primary)] flex items-center justify-center shrink-0">
                  <Fingerprint className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">Passkeys (WebAuthn / FIDO2)</p>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    {t('Inicia sesión sin contraseña con huella, Face ID, Windows Hello o llave física.')}
                  </p>
                </div>
              </div>

              {!webauthnOk ? (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[12px] text-amber-800 dark:text-amber-200">
                  {t('Passkeys requiere HTTPS (por ejemplo usando tu subdominio con Cloudflare Tunnel) o localhost.')}
                </div>
              ) : (
                <form onSubmit={handleRegisterPasskey} className="flex flex-wrap gap-2">
                  <input
                    value={passkeyName}
                    onChange={(e) => setPasskeyName(e.target.value)}
                    placeholder={t('Nombre (ej. MacBook, iPhone, PC)')}
                    className="flex-1 min-w-[180px] px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[13px] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={addingPasskey}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-60 text-white text-[12.5px] font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {addingPasskey ? t('Registrando...') : t('Añadir Passkey')}
                  </button>
                </form>
              )}

              {passkeys.length > 0 && (
                <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden bg-[var(--bg-elevated)]">
                  {passkeys.map((pk) => (
                    <div key={pk.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[12.5px]">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--text-primary)] truncate">{pk.name}</p>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {t('Creado:')} {pk.created_at.slice(0, 10)}
                          {pk.last_used_at ? ` · ${t('Último uso:')} ${pk.last_used_at.slice(0, 10)}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteMyPasskey(pk.id)}
                        title={t('Eliminar Passkey')}
                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-[13.5px] font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[var(--accent)]" />
                  {t('Sesiones activas')}
                </p>
                {sessions.filter((s) => !s.is_current).length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      void api
                        .revokeOtherSessions()
                        .then(async (res) => {
                          const refreshed = await api.listSessions();
                          setSessions(refreshed.sessions);
                          addToast(t('Se cerraron {n} sesión(es) adicional(es)', { n: res.revoked }), 'success');
                        })
                        .catch((err) => addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error'));
                    }}
                    className="px-3 py-1 rounded-full border border-red-300 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[12px] font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    {t('Cerrar las demás sesiones')}
                  </button>
                )}
              </div>
              {sessions.length === 0 ? (
                <p className="text-[12px] text-[var(--text-secondary)]">{t('No hay sesiones activas registradas.')}</p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden bg-[var(--bg-elevated)]">
                  {sessions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]">
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--text-primary)] truncate flex items-center gap-2">
                          <span className="truncate">{s.user_agent || t('Navegador web')}</span>
                          {s.is_current && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold">
                              {t('Actual')}
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-[var(--text-secondary)] font-mono">
                          {s.ip || '—'} · {s.last_seen_at.slice(0, 16).replace('T', ' ')}
                        </p>
                      </div>
                      {!s.is_current && (
                        <button
                          type="button"
                          onClick={() => {
                            void api
                              .revokeSession(s.id)
                              .then(() => {
                                setSessions((prev) => prev.filter((item) => item.id !== s.id));
                                addToast(t('Sesión cerrada'), 'success');
                              })
                              .catch((err) => addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error'));
                          }}
                          title={t('Cerrar sesión')}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <LogOut className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'backups' && (
          <div className="space-y-5">
            <form onSubmit={handleCreateBackup} className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5">
              <p className="text-[13px] font-semibold text-[var(--text-primary)]">{t('Nuevo backup programado')}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  required
                  value={bkName}
                  onChange={(e) => setBkName(e.target.value)}
                  placeholder={t('Nombre (ej. Documentos)')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12.5px] outline-none"
                />
                <select
                  value={bkSchedule}
                  onChange={(e) => setBkSchedule(e.target.value as 'daily' | 'weekly')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12.5px] outline-none"
                >
                  <option value="daily">{t('Diario')}</option>
                  <option value="weekly">{t('Semanal')}</option>
                </select>
                <input
                  required
                  value={bkSrc}
                  onChange={(e) => setBkSrc(e.target.value)}
                  placeholder={t('Ruta origen')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12px] font-mono outline-none"
                />
                <input
                  required
                  value={bkDst}
                  onChange={(e) => setBkDst(e.target.value)}
                  placeholder={t('Carpeta destino')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12px] font-mono outline-none"
                />
                {nodes.length > 0 && (
                  <select
                    value={bkDestNodeId}
                    onChange={(e) => setBkDestNodeId(e.target.value)}
                    className="sm:col-span-2 px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12.5px] outline-none"
                  >
                    <option value="">{t('Destino:')} {t('Servidor local')}</option>
                    {nodes.map((n) => (
                      <option key={n.id} value={String(n.id)}>
                        {t('Destino:')} {n.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="flex justify-end">
                <button type="submit" className="px-4 py-1.5 rounded-full bg-[var(--primary)] text-white text-[12.5px] font-medium">
                  {t('Programar')}
                </button>
              </div>
            </form>

            {isAdmin && (
              <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                    {t('Respaldo de configuración de Kova')}
                  </p>
                  <p className="text-[11.5px] text-[var(--text-secondary)]">
                    {t('Descarga una copia consistente de SQLite (usuarios, favoritos, etiquetas y nodos).')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void api.downloadExportDb().catch((err) =>
                      addToast(err instanceof Error ? err.message : t('Error en la operación'), 'error')
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('Descargar base de datos (.db)')}
                </button>
              </div>
            )}

            {backups.length > 0 && (
              <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)]">
                {backups.map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[12.5px]">
                    <div className="min-w-0">
                      <p className="font-medium text-[var(--text-primary)]">{b.name} ({b.schedule})</p>
                      <p className="text-[11px] font-mono text-[var(--text-secondary)] truncate">{b.source_path} → {b.destination_path}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          void api.runBackup(b.id).then(() => addToast('Backup ejecutado', 'success')).catch((e) => addToast(e.message, 'error'));
                        }}
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--accent)]"
                        title={t('Ejecutar ahora')}
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void api.deleteBackup(b.id).then(async () => {
                            const r = await api.listBackups();
                            setBackups(r.jobs);
                          });
                        }}
                        className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleSaveWebhook} className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
              <p className="text-[13px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-[var(--accent)]" />
                {t('Notificaciones Webhook (ntfy / Discord)')}
              </p>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://ntfy.sh/mi-canal-kova"
                className="w-full px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[12.5px] outline-none"
              />
              <div className="flex flex-wrap gap-4 text-[12px]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={lowDiskAlert} onChange={(e) => setLowDiskAlert(e.target.checked)} className="accent-[var(--primary)]" />
                  {t('Alerta poco espacio (< 10%)')}
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={backupAlert} onChange={(e) => setBackupAlert(e.target.checked)} className="accent-[var(--primary)]" />
                  {t('Avisar backups')}
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void api.testNotification().then(() => addToast('Prueba enviada', 'success')).catch((e) => addToast(e.message, 'error'))}
                  className="px-3 py-1.5 rounded-full border border-[var(--border-menu)] text-[12px]"
                >
                  {t('Probar')}
                </button>
                <button type="submit" className="px-4 py-1.5 rounded-full bg-[var(--primary)] text-white text-[12px] font-medium">
                  {t('Guardar')}
                </button>
              </div>
            </form>
          </div>
        )}

        {tab === 'servers' && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5">
              <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                {t('¿Cómo conectar un servidor remoto?')}
              </p>
              <ol className="space-y-2 text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[var(--bg-active)] text-[var(--text-active)] font-semibold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                    1
                  </span>
                  <span>
                    <strong className="text-[var(--text-primary)] font-semibold">{t('Añade el servidor aquí.')}</strong>{' '}
                    {t('Escribe un nombre y la URL con IP y puerto del equipo remoto (ej. http://192.168.1.50:8909). Deja el token vacío para que Kova genere uno automáticamente.')}
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[var(--bg-active)] text-[var(--text-active)] font-semibold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                    2
                  </span>
                  <span>
                    <strong className="text-[var(--text-primary)] font-semibold">{t('Despliega el agente en el servidor remoto.')}</strong>{' '}
                    {t('Copia el docker-compose.yml o el .env generado (ya incluye KOVA_MODE=agent y AGENT_TOKEN) y levántalo con docker compose up -d.')}
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[var(--bg-active)] text-[var(--text-active)] font-semibold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                    3
                  </span>
                  <span>
                    <strong className="text-[var(--text-primary)] font-semibold">{t('Verifica y cambia de servidor.')}</strong>{' '}
                    {t('Pulsa Probar en la lista para confirmar la conexión y cambia de servidor desde el selector de la barra lateral.')}
                  </span>
                </li>
              </ol>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!nodeName.trim() || !nodeUrl.trim()) return;
                setAddingNode(true);
                try {
                  const res = await api.createNode({
                    name: nodeName.trim(),
                    url: nodeUrl.trim(),
                    token: nodeTokenInput.trim() || undefined,
                  });
                  setAgentConfig({
                    nodeId: res.node.id,
                    name: res.node.name,
                    token: res.token,
                    dockerCompose: res.docker_compose,
                    envFile: res.env_file,
                  });
                  setAgentConfigFormat('compose');
                  setNodeName('');
                  setNodeUrl('');
                  setNodeTokenInput('');
                  const listRes = await api.listNodes();
                  setNodes(listRes.nodes);
                  await refreshNodes();
                  addToast(t('Servidor añadido'), 'success');
                } catch (err) {
                  addToast(err instanceof Error ? err.message : t('No se pudo añadir el servidor'), 'error');
                } finally {
                  setAddingNode(false);
                }
              }}
              className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5"
            >
              <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                {t('Añadir servidor remoto')}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  required
                  value={nodeName}
                  onChange={(e) => setNodeName(e.target.value)}
                  placeholder={t('Nombre del servidor (ej. VPS-01)')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12.5px] outline-none"
                />
                <input
                  required
                  type="url"
                  value={nodeUrl}
                  onChange={(e) => setNodeUrl(e.target.value)}
                  placeholder={t('URL del agente (ej. http://192.168.1.50:8909)')}
                  className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12px] font-mono outline-none"
                />
              </div>
              <input
                value={nodeTokenInput}
                onChange={(e) => setNodeTokenInput(e.target.value)}
                placeholder={t('Token opcional (se genera automático si se deja vacío)')}
                className="w-full px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-elevated)] text-[12px] font-mono outline-none"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={addingNode}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-60 text-white text-[12.5px] font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('Añadir servidor')}
                </button>
              </div>
            </form>

            {agentConfig && (
              <div className="p-3.5 rounded-2xl bg-[var(--bg-canvas)] border border-[var(--accent)]/40 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {t('Configuración del agente')} · {agentConfig.name}
                    </p>
                    <p className="text-[11.5px] text-[var(--text-secondary)]">
                      {t('Despliega este contenedor en el servidor remoto para conectarlo.')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(agentConfig.token);
                        setCopiedAgentToken(true);
                        addToast(t('Token copiado'), 'success');
                        window.setTimeout(() => setCopiedAgentToken(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-menu)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] text-[11.5px] font-medium"
                    >
                      {copiedAgentToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {t('Copiar token')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const content =
                          agentConfigFormat === 'compose'
                            ? agentConfig.dockerCompose
                            : agentConfig.envFile;
                        void navigator.clipboard?.writeText(content);
                        setCopiedAgentBlock(true);
                        addToast(
                          agentConfigFormat === 'compose' ? t('Compose copiado') : t('.env copiado'),
                          'success'
                        );
                        window.setTimeout(() => setCopiedAgentBlock(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-active)] text-[var(--text-active)] text-[11.5px] font-medium"
                    >
                      {copiedAgentBlock ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {t('Copiar')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgentConfig(null)}
                      className="px-2 py-1 rounded-lg text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      {t('Ocultar')}
                    </button>
                  </div>
                </div>
                <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setAgentConfigFormat('compose')}
                    className={`px-2.5 py-1 rounded-md font-medium font-mono transition-colors ${
                      agentConfigFormat === 'compose'
                        ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    docker-compose.yml
                  </button>
                  <button
                    type="button"
                    onClick={() => setAgentConfigFormat('env')}
                    className={`px-2.5 py-1 rounded-md font-medium font-mono transition-colors ${
                      agentConfigFormat === 'env'
                        ? 'bg-[var(--bg-active)] text-[var(--text-active)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    .env
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                  {agentConfigFormat === 'compose' ? agentConfig.dockerCompose : agentConfig.envFile}
                </pre>
              </div>
            )}

            {nodes.length === 0 ? (
              <div className="py-8 text-center text-[12.5px] text-[var(--text-secondary)]">
                {t('No hay servidores remotos configurados.')}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden">
                {nodes.map((n) => {
                  const st = nodeTests[n.id];
                  const isOpen = agentConfig?.nodeId === n.id;
                  const isEditing = editingNodeId === n.id;
                  return (
                    <div key={n.id} className="px-3.5 py-2.5 text-[12.5px] space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-[var(--text-primary)] truncate">{n.name}</span>
                            {st && st !== 'loading' && (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                                  st.ok
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                }`}
                              >
                                {st.ok
                                  ? `${t('En línea')}${st.version ? ` v${st.version}` : ''}${st.latency_ms != null ? ` · ${st.latency_ms}ms` : ''}`
                                  : t('Sin conexión')}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-[var(--text-secondary)] truncate">{n.url}</p>
                          {st && st !== 'loading' && !st.ok && st.error && (
                            <p className="text-[11px] text-red-500 truncate">{st.error}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              if (isOpen) {
                                setAgentConfig(null);
                                return;
                              }
                              try {
                                const res = await api.getNodeCompose(n.id);
                                setAgentConfig({
                                  nodeId: res.id,
                                  name: res.name,
                                  token: res.token,
                                  dockerCompose: res.docker_compose,
                                  envFile: res.env_file,
                                });
                                setAgentConfigFormat('compose');
                              } catch (err) {
                                addToast(err instanceof Error ? err.message : t('Error'), 'error');
                              }
                            }}
                            className="px-2.5 py-1 rounded-lg border border-[var(--border-menu)] text-[11.5px] font-medium hover:bg-[var(--bg-hover)]"
                          >
                            {isOpen ? t('Ocultar') : t('Ver config')}
                          </button>
                          <button
                            type="button"
                            disabled={st === 'loading'}
                            onClick={async () => {
                              setNodeTests((prev) => ({ ...prev, [n.id]: 'loading' }));
                              try {
                                const res = await api.testNode(n.id);
                                setNodeTests((prev) => ({ ...prev, [n.id]: res }));
                              } catch (err) {
                                setNodeTests((prev) => ({
                                  ...prev,
                                  [n.id]: { ok: false, error: err instanceof Error ? err.message : 'Error' },
                                }));
                              }
                            }}
                            className="px-2.5 py-1 rounded-lg border border-[var(--border-menu)] text-[11.5px] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60"
                          >
                            {st === 'loading' ? t('Probando...') : t('Probar')}
                          </button>
                          <button
                            type="button"
                            title={t('Editar servidor')}
                            onClick={() => {
                              if (isEditing) {
                                setEditingNodeId(null);
                                return;
                              }
                              setEditingNodeId(n.id);
                              setEditNodeName(n.name);
                              setEditNodeUrl(n.url);
                              setEditNodeToken('');
                            }}
                            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            title={t('Eliminar servidor')}
                            onClick={async () => {
                              try {
                                await api.deleteNode(n.id);
                                setAgentConfig((prev) => (prev && prev.nodeId === n.id ? null : prev));
                                setEditingNodeId((prev) => (prev === n.id ? null : prev));
                                setNodeTests((prev) => {
                                  const next = { ...prev };
                                  delete next[n.id];
                                  return next;
                                });
                                setNodes((prev) => prev.filter((item) => item.id !== n.id));
                                const listRes = await api.listNodes();
                                setNodes(listRes.nodes);
                                await refreshNodes();
                                addToast(t('Servidor eliminado'), 'success');
                              } catch (err) {
                                addToast(err instanceof Error ? err.message : t('No se pudo eliminar el servidor'), 'error');
                              }
                            }}
                            className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (!editNodeName.trim() || !editNodeUrl.trim()) return;
                            setSavingNode(true);
                            try {
                              const res = await api.updateNode(n.id, {
                                name: editNodeName.trim(),
                                url: editNodeUrl.trim(),
                                token: editNodeToken.trim() || undefined,
                              });
                              setAgentConfig((prev) =>
                                prev && prev.nodeId === n.id
                                  ? {
                                      nodeId: res.node.id,
                                      name: res.node.name,
                                      token: res.token,
                                      dockerCompose: res.docker_compose,
                                      envFile: res.env_file,
                                    }
                                  : prev
                              );
                              setNodeTests((prev) => {
                                const next = { ...prev };
                                delete next[n.id];
                                return next;
                              });
                              setEditingNodeId(null);
                              setEditNodeToken('');
                              const listRes = await api.listNodes();
                              setNodes(listRes.nodes);
                              await refreshNodes();
                              addToast(t('Servidor actualizado'), 'success');
                            } catch (err) {
                              addToast(
                                err instanceof Error ? err.message : t('No se pudo actualizar el servidor'),
                                'error'
                              );
                            } finally {
                              setSavingNode(false);
                            }
                          }}
                          className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              required
                              value={editNodeName}
                              onChange={(e) => setEditNodeName(e.target.value)}
                              placeholder={t('Nombre del servidor (ej. VPS-01)')}
                              className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[12.5px] outline-none"
                            />
                            <input
                              required
                              type="url"
                              value={editNodeUrl}
                              onChange={(e) => setEditNodeUrl(e.target.value)}
                              placeholder={t('URL del agente (ej. http://192.168.1.50:8909)')}
                              className="px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[12px] font-mono outline-none"
                            />
                          </div>
                          <input
                            value={editNodeToken}
                            onChange={(e) => setEditNodeToken(e.target.value)}
                            placeholder={t('Nuevo token (opcional, vacío mantiene el actual)')}
                            className="w-full px-3 py-1.5 rounded-xl border border-[var(--border-menu)] bg-[var(--bg-canvas)] text-[12px] font-mono outline-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingNodeId(null)}
                              className="px-3 py-1 rounded-lg border border-[var(--border-menu)] text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                            >
                              {t('Cancelar')}
                            </button>
                            <button
                              type="submit"
                              disabled={savingNode}
                              className="px-3.5 py-1 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] disabled:opacity-60 text-white text-[12px] font-medium"
                            >
                              {t('Guardar')}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'about' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5 flex items-center gap-4">
              <img src="/logo.svg" alt="Kova" className="w-14 h-14 shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center flex-wrap gap-2">
                  <h3 className="text-[18px] font-bold tracking-tight text-[var(--text-primary)]">
                    {systemInfo?.app_name || 'Kova'}
                  </h3>
                  <span className="text-[11px] font-mono font-medium px-2.5 py-0.5 rounded-full bg-[var(--bg-active)] text-[var(--primary)]">
                    v{systemInfo?.version || '—'}
                  </span>
                </div>
                <p className="text-[12.5px] text-[var(--text-secondary)] mt-1">
                  {t('Explorador de archivos web y panel de administración para servidores Linux.')}
                </p>
                <p className="text-[11.5px] text-[var(--text-secondary)] mt-0.5 opacity-80">
                  {t('Del finés kova («sólido»), raíz de kovalevy («disco duro»).')}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">{t('Actualizaciones')}</p>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    {t('Consulta los últimos releases en GitHub')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={() => void handleCheckUpdate()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--border-menu)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                  {checkingUpdate ? t('Comprobando...') : t('Comprobar')}
                </button>
              </div>

              {updateInfo?.update_available ? (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/35 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[12.5px] font-semibold text-amber-900 dark:text-amber-200">
                      {t('Nueva versión disponible:')} <span className="font-mono">v{updateInfo.latest_version}</span>{' '}
                      <span className="font-normal opacity-80">(v{updateInfo.current_version})</span>
                    </p>
                    <a
                      href={updateInfo.release_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-amber-800 dark:text-amber-300 hover:underline"
                    >
                      {t('Ver novedades')}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 py-2">
                    <code className="text-[11.5px] font-mono text-[var(--text-primary)] truncate">
                      docker compose pull &amp;&amp; docker compose up -d
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyUpdateCmd}
                      title={t('Copiar comando')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
                    >
                      {copiedUpdateCmd ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedUpdateCmd ? t('Copiado') : t('Copiar')}
                    </button>
                  </div>
                </div>
              ) : updateInfo?.checked ? (
                <p className="text-[12.5px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <Check className="w-4 h-4 shrink-0" />
                  {t('Estás usando la última versión disponible.')}
                </p>
              ) : updateInfo && !updateInfo.checked ? (
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {t('No se pudo comprobar en GitHub (modo offline o sin acceso a internet).')}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                { label: t('Versión'), value: `v${systemInfo?.version || '—'}` },
                { label: t('Licencia'), value: 'GNU AGPLv3' },
                { label: t('Stack'), value: 'FastAPI · React · SQLite' },
                { label: t('Autor'), value: 'gmsec.cc' },
                {
                  label: t('Servidor'),
                  value: systemInfo ? `${systemInfo.hostname} (${systemInfo.os})` : '—',
                },
                { label: t('Plataforma'), value: 'Docker (linux/amd64, arm64)' },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                >
                  <p className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                    {item.label}
                  </p>
                  <p className="text-[13px] font-medium text-[var(--text-primary)] font-mono truncate mt-0.5">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
        </div>
      </div>
    </ModalShell>
  );
};
