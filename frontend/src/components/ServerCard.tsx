import PersonalOAuthControls from './PersonalOAuthControls';
import { Link } from 'react-router-dom';
import { useState, useRef, useEffect, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Box,
  ChevronRight,
  Code2,
  BookOpen,
  AlertCircle,
  Copy,
  CopyPlus,
  Check,
  RefreshCw,
  Wrench,
  MessageSquare,
  FileText,
  MoreHorizontal,
  X,
  Edit3,
  Trash2,
  DownloadCloud,
  LogOut,
  Package,
  type LucideIcon,
} from 'lucide-react';
import {
  Server,
  ServerCost,
  ServerResourceUsage,
  ServerLifecycleAction,
  ServerLifecycleOperation,
  ServerLifecycleResult,
} from '@/types';
import { formatTokens } from '@/utils/contextCost';
import { ServerStatusDot } from '@/components/ui/StatusDot';
import ToolCard from '@/components/ui/ToolCard';
import PromptCard from '@/components/ui/PromptCard';
import ResourceCard from '@/components/ui/ResourceCard';
import DeleteDialog from '@/components/ui/DeleteDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import CopyClientConfigDialog from '@/components/ui/CopyClientConfigDialog';
import EndpointCopyMenu from '@/components/ui/EndpointCopyMenu';
import CopyTokenPickerDialog from '@/components/ui/CopyTokenPickerDialog';
import ServerTokenConfigDialog from '@/components/ServerTokenConfigDialog';
import { useServerCopyTokens } from '@/hooks/useServerCopyTokens';
import { Select } from '@/components/ui/Select';
import { toClientSnippetTarget, type ClientSnippetTarget } from '@/utils/mcpClientSnippets';
import { copyText } from '@/utils/clipboard';
import { Switch } from '@/components/ui/ToggleGroup';
import { useToast } from '@/contexts/ToastContext';
import { useRuntimeSettings, useSettingsActions } from '@/hooks/useSettingsData';
import { useNewTools } from '@/hooks/useNewTools';
import { upstreamToolName } from '@/utils/toolChanges';
import { useAuth } from '@/contexts/AuthContext';
import { authorizeServerOAuth } from '@/services/serverOAuthService';
import { canManageServer } from '@/utils/serverPermissions';
import { getServerTagList } from '@/utils/serverTags';
import type { ServerFormTab } from '@/utils/serverFormUi';
import {
  getServerVisibilityDisplay,
  getServerVisibilityOptions,
  normalizeServerVisibility,
} from '@/utils/serverVisibility';

interface ServerCardProps {
  server: Server;
  cost?: ServerCost;
  resource?: ServerResourceUsage;
  onRemove: (serverName: string) => void;
  onEdit: (server: Server, initialTab?: ServerFormTab) => void;
  onDuplicate?: (server: Server) => void;
  isDuplicating?: boolean;
  onToggle?: (server: Server, enabled: boolean) => Promise<boolean>;
  onVisibilityChange?: (server: Server, visibility: 'private' | 'group' | 'public') => Promise<boolean>;
  onRefresh?: () => void;
  onReload?: (server: Server) => Promise<boolean>;
  onReinstall?: (server: Server) => Promise<boolean>;
  onLifecycle?: (
    server: Server,
    action: ServerLifecycleAction,
    targetVersion?: string,
    onProgress?: (operation: ServerLifecycleOperation) => void,
  ) => Promise<ServerLifecycleResult>;
  onOAuthDisconnect?: (server: Server) => Promise<boolean>;
}

type CapabilityTabKey = 'tools' | 'prompts' | 'resources';

type CapabilitySummary = {
  key: CapabilityTabKey;
  icon: LucideIcon;
  label: string;
  total: number;
  enabled: number;
};

interface LoadingControlProps {
  isLoading: boolean;
  children: ReactNode;
  className?: string;
  overlayStyle?: CSSProperties;
  spinnerSize?: number;
}

const LoadingControl = ({
  isLoading,
  children,
  className,
  overlayStyle,
  spinnerSize = 12,
}: LoadingControlProps) => (
  <div className={className ? `relative flex items-center ${className}` : 'relative flex items-center'} aria-busy={isLoading}>
    <div
      className="flex w-full items-center justify-center"
      style={{
        visibility: isLoading ? 'hidden' : 'visible',
        pointerEvents: isLoading ? 'none' : 'auto',
      }}
    >
      {children}
    </div>
    {isLoading && (
      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
        style={{
          background: 'var(--hub-surface)',
          border: '1px solid var(--hub-line-2)',
          borderRadius: 8,
          ...overlayStyle,
        }}
      >
        <RefreshCw size={spinnerSize} className="animate-spin" style={{ color: 'var(--hub-ink-3)' }} />
      </div>
    )}
  </div>
);

const CapabilityIcon = ({ icon: Icon }: { icon: LucideIcon }) => (
  <span className="hub-server-capability-icon" aria-hidden="true">
    <Icon size={11.5} strokeWidth={1.9} className="block" />
  </span>
);

const transportLabel = (t: any, type?: string) => {
  if (!type) return null;
  if (type === 'stdio') return t('server.typeStdio') || 'stdio';
  if (type === 'sse') return t('server.typeSse') || 'sse';
  if (type === 'streamable-http') return t('server.typeStreamableHttp') || 'http';
  if (type === 'openapi') return t('server.typeOpenapi') || 'openapi';
  if (type === 'graphql') return t('server.typeGraphql') || 'graphql';
  return type;
};

const MCP_APPS_MIME_TYPE = 'text/html;profile=mcp-app';

const hasMcpAppsMetadata = (metadata?: Record<string, unknown>) => {
  if (!metadata) return false;
  return Boolean(metadata.ui || metadata['ui/resourceUri']);
};

const serverExposesMcpApp = (server: Server) => {
  return Boolean(
    server.tools?.some((tool) => hasMcpAppsMetadata(tool._meta)) ||
      server.resources?.some(
        (resource) =>
          resource.uri?.startsWith('ui://') ||
          resource.mimeType === MCP_APPS_MIME_TYPE ||
          hasMcpAppsMetadata(resource._meta),
      ),
  );
};

const ServerCard = ({
  server,
  cost,
  resource,
  onRemove,
  onEdit,
  onDuplicate,
  isDuplicating = false,
  onToggle,
  onVisibilityChange,
  onRefresh,
  onReload,
  onReinstall,
  onLifecycle,
  onOAuthDisconnect,
}: ServerCardProps) => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { installConfig, nameSeparator, initialLoading } = useRuntimeSettings();
  const { exportMCPSettings } = useSettingsActions();
  const { auth } = useAuth();
  // Wait for the real name separator and user, or the baseline can store wrong names.
  const { newTools, acknowledge: acknowledgeNewTools } = useNewTools(
    server,
    nameSeparator,
    auth.user?.username,
    !initialLoading && !auth.loading,
  );
  const newToolSet = new Set(newTools);
  const baseUrl = installConfig?.baseUrl?.replace(/\/+$/, '') || '';

  const [expanded, setExpanded] = useState(false);
  const [expandedTab, setExpandedTab] = useState<'tools' | 'prompts' | 'resources' | 'cost' | null>(
    null,
  );
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showReinstallDialog, setShowReinstallDialog] = useState(false);
  const [showOAuthDisconnectDialog, setShowOAuthDisconnectDialog] = useState(false);
  const [clientConfigTarget, setClientConfigTarget] = useState<ClientSnippetTarget | null>(null);
  const [tokenPickerMode, setTokenPickerMode] = useState<'key-url' | 'bearer-json' | null>(null);
  const [initialPickerTokenId, setInitialPickerTokenId] = useState('');
  const [tokenConfigOpen, setTokenConfigOpen] = useState(false);
  const [tokenCopyBusy, setTokenCopyBusy] = useState(false);
  const tokenCopyLockRef = useRef(false);
  const [isToggling, setIsToggling] = useState(false);
  const [isUpdatingVisibility, setIsUpdatingVisibility] = useState(false);
  const [isReloading, setIsReloading] = useState(false);
  const [isReinstalling, setIsReinstalling] = useState(false);
  const [lifecyclePhase, setLifecyclePhase] = useState('');
  const [isDisconnectingOAuth, setIsDisconnectingOAuth] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showErrorPopover, setShowErrorPopover] = useState(false);
  const [copiedError, setCopiedError] = useState(false);
  const [showVersionPopover, setShowVersionPopover] = useState(false);
  const [copiedSpecKey, setCopiedSpecKey] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const errorPopoverRef = useRef<HTMLDivElement>(null);
  const versionPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setShowMenu(false);
      if (errorPopoverRef.current && !errorPopoverRef.current.contains(event.target as Node))
        setShowErrorPopover(false);
      if (versionPopoverRef.current && !versionPopoverRef.current.contains(event.target as Node))
        setShowVersionPopover(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowVersionPopover(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const totalTools = server.tools?.length || 0;
  const enabledTools = server.tools?.filter((tool) => tool.enabled !== false).length || 0;
  const totalPrompts = server.prompts?.length || 0;
  const enabledPrompts = server.prompts?.filter((p) => p.enabled !== false).length || 0;
  const totalResources = server.resources?.length || 0;
  const enabledResources = server.resources?.filter((r) => r.enabled !== false).length || 0;
  const isMcpApp = serverExposesMcpApp(server);
  const enabled = server.enabled !== false;
  const canManage = canManageServer(server, auth.user);
  const isStdioServer =
    server.config?.type === 'stdio' ||
    (!server.config?.type && Boolean(server.config?.command));
  const runtimeMode: 'sandbox' | 'general' | 'shared' | 'local' =
    server.runtimeMode ??
    (server.sandboxed !== undefined
      ? server.sandboxed
        ? 'sandbox'
        : 'local'
      : typeof server.config?.sandbox === 'object' && server.config.sandbox !== null
        ? server.config.sandbox.profile === 'general' ||
          server.config.sandbox.profile === 'shared' ||
          server.config.sandbox.profile === 'local'
          ? server.config.sandbox.profile
          : 'sandbox'
        : server.config?.sandbox === true
          ? 'sandbox'
          : 'local');
  const serverStagingAdapter = server.config?.staging?.adapter;
  const serverHasStagingAdapter = Boolean(serverStagingAdapter);
  // Reinstall is only available for stdio servers using npx or uvx
  const supportsReinstall =
    server.config?.command === 'npx' || server.config?.command === 'uvx';
  const packageVersion = supportsReinstall ? server.packageVersion : undefined;
  const displayedVersion = packageVersion || server.version;
  const isRemoteServer = Boolean(
    server.config?.url ||
      server.requestScoped ||
      resource?.runtime === 'remote' ||
      server.config?.type === 'streamable-http' ||
      server.config?.type === 'sse' ||
      server.config?.type === 'openapi' ||
      server.config?.type === 'graphql',
  );
  const shortInstanceId = server.instanceId
    ? server.instanceId.replace(/-/g, '').slice(0, 8)
    : undefined;

  const handleCopyInstanceId = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!server.instanceId) return;
    const ok = await copyText(server.instanceId);
    if (ok) showToast(t('common.copySuccess') || 'Copied', 'success');
  };

  const handleCopySpec = async (e: React.MouseEvent, value: string, key: string) => {
    e.stopPropagation();
    const ok = await copyText(value);
    if (ok) {
      setCopiedSpecKey(key);
      window.setTimeout(() => setCopiedSpecKey((current) => (current === key ? null : current)), 1500);
    }
  };
  const supportsOAuthDisconnect = Boolean(server.config?.oauth?.identityMode !== 'personal' && server.oauth?.connected && onOAuthDisconnect);

  const handleToggle = async (nextEnabled: boolean) => {
    if (!canManage || isToggling || !onToggle) return;
    setIsToggling(true);
    try {
      await onToggle(server, nextEnabled);
    } finally {
      setIsToggling(false);
    }
  };

  const handleReload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowMenu(false);
    if (!canManage || isReloading || !onReload) return;
    setIsReloading(true);
    try {
      const success = await onReload(server);
      if (success) {
        showToast(t('server.reloadSuccess') || 'Server reloaded successfully', 'success');
      } else {
        showToast(t('server.reloadError', { serverName: server.name }) || 'Failed to reload', 'error');
      }
    } finally {
      setIsReloading(false);
    }
  };

  const lifecyclePhaseLabel = (phase: string): string => {
    const labels: Record<string, string> = {
      queued: t('server.lifecyclePhaseQueued'),
      prefetching: t('server.lifecyclePhasePrefetching'),
      stopping: t('server.lifecyclePhaseStopping'),
      switching: t('server.lifecyclePhaseSwitching'),
      cleaning: t('server.lifecyclePhaseCleaning'),
      'awaiting-verify': t('server.lifecyclePhaseAwaitingVerify'),
      verifying: t('server.lifecyclePhaseVerifying'),
      committing: t('server.lifecyclePhaseCommitting'),
      'rolling-back': t('server.lifecyclePhaseRollingBack'),
      done: t('server.lifecyclePhaseDone'),
    };
    return labels[phase] || phase || t('server.lifecyclePhaseQueued');
  };

  const runLifecycleAction = async (action: ServerLifecycleAction, targetVersion?: string) => {
    setShowMenu(false);
    if (!canManage || isReinstalling || !onLifecycle) return;
    setIsReinstalling(true);
    setLifecyclePhase('queued');
    try {
      const result = await onLifecycle(server, action, targetVersion, (operation) => {
        setLifecyclePhase(operation.phase);
      });
      if (result.status === 'rolled-back') {
        showToast(result.message || t('server.lifecycleRolledBack'), 'warning');
      } else if (result.success) {
        showToast(result.message || t('server.reinstallSuccess'), 'success');
      } else {
        showToast(
          result.message || t('server.reinstallError', { serverName: server.name }),
          'error',
        );
      }
    } finally {
      setIsReinstalling(false);
      setLifecyclePhase('');
    }
  };

  const handleReinstall = async () => {
    if (onLifecycle) {
      await runLifecycleAction('reinstall');
      return;
    }
    setShowMenu(false);
    if (!canManage || isReinstalling || !onReinstall) return;
    setIsReinstalling(true);
    try {
      const success = await onReinstall(server);
      if (success) {
        showToast(t('server.reinstallSuccess'), 'success');
      } else {
        showToast(
          t('server.reinstallError', { serverName: server.name }) || 'Failed to reinstall',
          'error',
        );
      }
    } finally {
      setIsReinstalling(false);
    }
  };

  const handleOAuthDisconnect = async () => {
    setShowMenu(false);
    if (!canManage || isDisconnectingOAuth || !onOAuthDisconnect) return;
    setIsDisconnectingOAuth(true);
    try {
      const success = await onOAuthDisconnect(server);
      if (success) {
        showToast(t('server.disconnectOAuthSuccess') || 'Server OAuth disconnected', 'success');
      } else {
        showToast(
          t('server.disconnectOAuthError', { serverName: server.name }) || 'Failed to disconnect OAuth',
          'error',
        );
      }
    } finally {
      setIsDisconnectingOAuth(false);
    }
  };

  const handleVisibilityChange = async (nextValue: string) => {
    if (!canManage || isUpdatingVisibility || !onVisibilityChange) return;

    const nextVisibility = nextValue as 'private' | 'group' | 'public';
    if (nextVisibility === normalizeServerVisibility(server.visibility ?? server.config?.visibility)) {
      return;
    }

    setIsUpdatingVisibility(true);
    try {
      await onVisibilityChange(server, nextVisibility);
    } finally {
      setIsUpdatingVisibility(false);
    }
  };

  const handleCopyError = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!server.error) return;
    const ok = await copyText(server.error);
    if (ok) {
      setCopiedError(true);
      showToast(t('common.copySuccess') || 'Copied', 'success');
      setTimeout(() => setCopiedError(false), 1500);
    } else {
      showToast(t('common.copyFailed') || 'Copy failed', 'error');
    }
  };

  const handleCopyConfig = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowMenu(false);
    if (!canManage) return;
    try {
      const result = await exportMCPSettings(server.name);
      const exported = result?.data?.mcpServers?.[server.name];
      if (!result || !result.success || !exported) {
        showToast(result?.message || t('common.copyFailed') || 'Copy failed', 'error');
        return;
      }
      setClientConfigTarget(toClientSnippetTarget(server.name, exported));
    } catch (error) {
      console.error('Error copying server configuration:', error);
      showToast(t('common.copyFailed') || 'Copy failed', 'error');
    }
  };

  const [isAuthorizingOAuth, setIsAuthorizingOAuth] = useState(false);

  const handleOAuth = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isAuthorizingOAuth) return;

    // Open during the click gesture; browsers may block popups opened after an await.
    const w = 600;
    const h = 700;
    const left = window.screen.width / 2 - w / 2;
    const top = window.screen.height / 2 - h / 2;
    // A new window per attempt: a shared window name would hand two cards'
    // pending authorizations the same window, so one card's cleanup (close on
    // failure or "connected") would close the other card's sign-in.
    const openPopup = (url: string) =>
      window.open(url, '_blank', `popup,width=${w},height=${h},left=${left},top=${top}`);

    // The stored URL expires 10 minutes after it was generated (#1682). Managers ask the
    // hub for one the callback will still accept; others can only use the stored link.
    let authorizationUrl = server.oauth?.authorizationUrl;
    let clientIdConfigured = server.oauth?.clientIdConfigured;
    if (canManage) {
      const popup = openPopup('about:blank');
      if (popup) popup.opener = null;
      setIsAuthorizingOAuth(true);
      try {
        const result = await authorizeServerOAuth(server.name);
        if (!result.success || !result.data) {
          throw new Error(result.message || t('status.oauthAuthorizeError'));
        }
        if (result.data.status === 'connected') {
          popup?.close();
          showToast(t('status.oauthAlreadyConnected'), 'success');
          onRefresh?.();
          return;
        }
        authorizationUrl = result.data.authorizationUrl;
        clientIdConfigured = result.data.clientIdConfigured;
        if (!authorizationUrl) {
          throw new Error(t('status.oauthAuthorizeError'));
        }
        // The user may have closed the blank window while the hub prepared the link.
        if (popup && !popup.closed) {
          popup.location.replace(authorizationUrl);
        } else if (!openPopup(authorizationUrl)) {
          // Outside the click gesture the browser usually blocks this second attempt.
          showToast(t('status.oauthPopupBlocked'), 'warning');
          onRefresh?.();
          return;
        }
        onRefresh?.();
      } catch (error) {
        popup?.close();
        showToast(error instanceof Error ? error.message : t('status.oauthAuthorizeError'), 'error');
        return;
      } finally {
        setIsAuthorizingOAuth(false);
      }
    } else if (authorizationUrl) {
      if (!openPopup(authorizationUrl)) {
        showToast(t('status.oauthPopupBlocked'), 'warning');
        return;
      }
    } else {
      // The stored link expired (it is dropped at startup) and only someone who
      // manages the server can start a new authorization.
      showToast(t('status.oauthAskManager'), 'info');
      return;
    }

    showToast(t('status.oauthWindowOpened'), 'info');
    // When a static clientId is configured, the provider's OAuth client is registered
    // with its own redirect-URI allow-list, which often excludes this hub's callback and
    // makes the provider reject the authorize request with "invalid redirect_uri". Warn the
    // user and point them to removing clientId so OneHub can dynamically register its own.
    if (clientIdConfigured) {
      showToast(t('status.oauthClientIdHint'), 'warning');
    }
  };

  const handleToolToggle = async (toolName: string, enabled: boolean) => {
    try {
      const { toggleTool } = await import('@/services/toolService');
      const result = await toggleTool(server.name, toolName, enabled);
      if (result.success) {
        showToast(t(enabled ? 'tool.enableSuccess' : 'tool.disableSuccess', { name: toolName }), 'success');
        onRefresh?.();
      } else {
        showToast(result.error || t('tool.toggleFailed'), 'error');
      }
    } catch (err) {
      console.error(err);
      showToast(t('tool.toggleFailed'), 'error');
    }
  };

  const handlePromptToggle = async (promptName: string, enabled: boolean) => {
    try {
      const { togglePrompt } = await import('@/services/promptService');
      const result = await togglePrompt(server.name, promptName, enabled);
      if (result.success) {
        showToast(t(enabled ? 'tool.enableSuccess' : 'tool.disableSuccess', { name: promptName }), 'success');
        onRefresh?.();
      } else {
        showToast(result.error || t('tool.toggleFailed'), 'error');
      }
    } catch (err) {
      console.error(err);
      showToast(t('tool.toggleFailed'), 'error');
    }
  };

  const handleResourceToggle = async (resourceUri: string, enabled: boolean) => {
    try {
      const { toggleResource } = await import('@/services/resourceService');
      const result = await toggleResource(server.name, resourceUri, enabled);
      if (result.success) {
        showToast(t(enabled ? 'tool.enableSuccess' : 'tool.disableSuccess', { name: resourceUri }), 'success');
        onRefresh?.();
      } else {
        showToast(result.error || t('tool.toggleFailed'), 'error');
      }
    } catch (err) {
      console.error(err);
      showToast(t('tool.toggleFailed'), 'error');
    }
  };

  const handleToolDescriptionUpdate = (_name: string, _desc: string, options?: { restored?: boolean }) => {
    showToast(
      options?.restored ? t('tool.restoreDefaultSuccess') : t('tool.descriptionUpdateSuccess'),
      'success',
    );
    onRefresh?.();
  };

  const handleToolTagsUpdate = () => {
    showToast(t('tool.tagsUpdateSuccess'), 'success');
    onRefresh?.();
  };

  const handlePromptDescriptionUpdate = (_name: string, _desc: string, options?: { restored?: boolean }) => {
    showToast(
      options?.restored ? t('prompt.restoreDefaultSuccess') : t('prompt.descriptionUpdateSuccess'),
      'success',
    );
    onRefresh?.();
  };

  const handleResourceDescriptionUpdate = async (
    resourceUri: string,
    description: string,
    options?: { restored?: boolean },
  ) => {
    try {
      const { updateResourceDescription, resetResourceDescription } = await import(
        '@/services/resourceService'
      );
      const result = options?.restored
        ? await resetResourceDescription(server.name, resourceUri)
        : await updateResourceDescription(server.name, resourceUri, description);
      if (result.success) {
        showToast(
          options?.restored
            ? t('builtinResources.restoreDefaultSuccess')
            : t('builtinResources.descriptionUpdateSuccess'),
          'success',
        );
        onRefresh?.();
      } else {
        showToast(
          result.error ||
            (options?.restored
              ? t('builtinResources.restoreDefaultFailed')
              : t('builtinResources.descriptionUpdateFailed')),
          'error',
        );
      }
    } catch (err) {
      console.error(err);
      showToast(
        options?.restored
          ? t('builtinResources.restoreDefaultFailed')
          : t('builtinResources.descriptionUpdateFailed'),
        'error',
      );
    }
  };

  // Derive the launch command/URL for the technical display.
  const launchCmd = (() => {
    const c = server.config;
    if (!c) return '';
    if (c.url) return c.url;
    const parts: string[] = [];
    if (c.command) parts.push(c.command);
    if (c.args?.length) parts.push(...c.args);
    return parts.join(' ');
  })();

  const serverEndpoint = `${baseUrl}/mcp/${server.name}`;
  const serverOpenApiEndpoint = `${baseUrl}/openapi/${encodeURIComponent(server.name)}`;

  const copyEndpoint = async (value: string) => {
    const ok = await copyText(value);
    showToast(
      ok ? t('common.copySuccess') || 'Copied' : t('common.copyFailed') || 'Failed',
      ok ? 'success' : 'error',
    );
  };

  const {
    tokens: copyTokens,
    loadTokens,
    resolveToken,
    createTokenKey,
  } = useServerCopyTokens(server);

  const buildTokenSnippet = (mode: 'key-url' | 'bearer-json', token: string): string => {
    if (mode === 'key-url') return `${serverEndpoint}?key=${token}`;
    return JSON.stringify(
      {
        mcpServers: {
          [server.name]: {
            url: serverEndpoint,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    );
  };

  const rememberStorageKey = `onehub:copy-token-choice:${auth.user?.username || 'default'}`;

  const startTokenCopy = async (mode: 'key-url' | 'bearer-json') => {
    if (tokenCopyLockRef.current) return;
    tokenCopyLockRef.current = true;
    setTokenCopyBusy(true);
    try {
      const keys = await loadTokens();
      if (keys.length === 0) {
        const created = await createTokenKey();
        const ok = await copyText(buildTokenSnippet(mode, created.token));
        if (!ok) throw new Error(t('common.copyFailed'));
        showToast(
          t('serverCopy.autoCreatedAndCopied', { name: created.name }),
          'success',
        );
        return;
      }
      if (keys.length === 1) {
        const token = await resolveToken(keys[0].id);
        const ok = await copyText(buildTokenSnippet(mode, token));
        if (!ok) throw new Error(t('common.copyFailed'));
        showToast(t('serverCopy.copiedWithKey', { name: keys[0].name }), 'success');
        return;
      }
      const savedId = localStorage.getItem(rememberStorageKey) || '';
      setInitialPickerTokenId(
        keys.some((item) => item.id === savedId) ? savedId : keys[0].id,
      );
      setTokenPickerMode(mode);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('common.copyFailed'), 'error');
    } finally {
      tokenCopyLockRef.current = false;
      setTokenCopyBusy(false);
    }
  };

  const openTokenTemplates = async () => {
    try {
      await loadTokens();
      setTokenConfigOpen(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('serverCopy.loadKeysFailed'), 'error');
    }
  };

  const pickerModeLabel =
    tokenPickerMode === 'key-url'
      ? t('copyMenu.keyUrl', { defaultValue: '复制 URL（带 ?key= token）' })
      : t('copyMenu.bearerConfig', { defaultValue: '复制通用 mcp.json（Bearer）' });
  const translateVisibility = (key: string, options?: { defaultValue?: string }) => t(key, options);
  const visibility = getServerVisibilityDisplay(
    translateVisibility,
    server.visibility ?? server.config?.visibility,
  );
  const visibilityOptions = getServerVisibilityOptions(translateVisibility, visibility.value);
  // Optional repository/documentation links (#1495). Missing links render
  // nothing at all, so a server without metadata keeps the compact row height.
  const serverLinks: Array<{
    key: string;
    href: string;
    label: string;
    Icon: LucideIcon;
  }> = [];
  if (server.config?.repositoryUrl) {
    serverLinks.push({
      key: 'repository',
      href: server.config.repositoryUrl,
      label: t('server.repositoryLink'),
      Icon: Code2,
    });
  }
  if (server.config?.documentationUrl) {
    serverLinks.push({
      key: 'documentation',
      href: server.config.documentationUrl,
      label: t('server.documentationLink'),
      Icon: BookOpen,
    });
  }

  const capabilitySummaries: CapabilitySummary[] = [
    {
      key: 'tools',
      icon: Wrench,
      total: totalTools,
      enabled: enabledTools,
      label: t('server.tools'),
    },
    {
      key: 'prompts',
      icon: MessageSquare,
      total: totalPrompts,
      enabled: enabledPrompts,
      label: t('server.prompts'),
    },
    {
      key: 'resources',
      icon: FileText,
      total: totalResources,
      enabled: enabledResources,
      label: t('nav.resources'),
    },
  ];

  return (
    <>
      <div
        className="hub-card overflow-visible"
        style={{ marginBottom: 10 }}
      >
        {/* Main row */}
        <div
          className="hub-server-card-row cursor-pointer px-4 py-3 transition-colors hover:bg-[var(--hub-surface-hover)]"
          onClick={() => setExpanded(!expanded)}
        >
          {/* Runtime instance ID: stable on reload, regenerated on delete + re-add */}
          <div className="hub-server-iid-cell">
            <button
              type="button"
              className="hub-server-iid-btn"
              onClick={handleCopyInstanceId}
              title={`${t('server.instanceIdTitle', { defaultValue: '运行时实例 ID：页面刷新不变，删除后重新添加会重新生成。点击复制完整 ID' })}${server.instanceId ? `\n${server.instanceId}` : ''}`}
              disabled={!server.instanceId}
            >
              {shortInstanceId ? `#${shortInstanceId}` : '—'}
            </button>
          </div>

          {/* Fixed two-line CPU / memory slot: HTTP servers intentionally leave it blank */}
          {isRemoteServer ? (
            <div className="hub-server-usage-cell is-remote" aria-hidden="true" />
          ) : resource ? (
            (() => {
              const memUsed = resource.memUsedMb !== undefined ? Math.round(resource.memUsedMb) : undefined;
              const memLimit = resource.memLimitMb;
              const hasMemLimit = typeof memLimit === 'number' && memLimit > 0;
              const cpuText =
                resource.cpuPct !== undefined
                  ? `${Number(resource.cpuPct.toFixed(2))}%`
                  : '—';
              const cpuLabel = t('server.usageCpuLabel', { defaultValue: 'CPU' });
              const memLabel = t('server.usageMemLabel', { defaultValue: '内存' });
              const tip = hasMemLimit
                ? t('server.resourcePillTitle', {
                    defaultValue: '内存 {{used}} / {{limit}} MiB · CPU {{cpu}}% · 进程 {{pids}}',
                    used: resource.memUsedMb,
                    limit: memLimit,
                    cpu: resource.cpuPct ?? '—',
                    pids: resource.pids ?? '—',
                  })
                : t('server.resourcePillNoLimitTitle', {
                    defaultValue: '进程 RSS {{used}} MiB · 无独立内存上限（与同一运行环境内其他服务共享）',
                    used: resource.memUsedMb ?? '—',
                  });
              return (
                <div className="hub-server-usage-cell" data-resource-server={server.name} title={tip}>
                  <div className="hub-usage-line">
                    <span className="hub-usage-k">{cpuLabel}</span>
                    <span className="hub-usage-v">{cpuText}</span>
                  </div>
                  <div className="hub-usage-line">
                    <span className="hub-usage-k">{memLabel}</span>
                    <span className="hub-usage-v">{memUsed !== undefined ? `${memUsed} MiB` : '—'}</span>
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="hub-server-usage-cell" aria-busy="true" data-resource-loading={server.name}>
              <div className="hub-usage-line">
                <span className="hub-usage-k">{t('server.usageCpuLabel', { defaultValue: 'CPU' })}</span>
                <span className="hub-usage-skeleton" style={{ width: 30 }} />
              </div>
              <div className="hub-usage-line">
                <span className="hub-usage-k">{t('server.usageMemLabel', { defaultValue: '内存' })}</span>
                <span className="hub-usage-skeleton" style={{ width: 44 }} />
              </div>
            </div>
          )}

          {/* Identity: status + name / alias / version / runtime mode */}
          <div className="hub-server-card-id min-w-0">
            <div className="hub-server-card-id-lead">
              <ChevronRight
                size={12}
                style={{
                  color: 'var(--hub-ink-3)',
                  transform: expanded ? 'rotate(90deg)' : 'none',
                  transition: 'transform 0.15s',
                  flexShrink: 0,
                }}
              />
              <div className="hub-server-card-status-slot">
                {!server.requestScoped && server.config?.oauth?.identityMode === 'personal' ? null : (
                  <ServerStatusDot
                    status={server.status}
                    enabled={server.enabled}
                    startOnDemand={server.config?.startOnDemand === true}
                    requestScoped={server.requestScoped}
                    onAuthClick={handleOAuth}
                    className="hub-server-card-status"
                  />
                )}
              </div>
            </div>
            <div className="hub-server-card-id-lines min-w-0">
              <div className="hub-server-card-id-grid">
                <span
                  className="font-sans font-medium hub-server-card-id-name hub-truncate-tip"
                  data-tip={server.config?.displayName ? `${server.config.displayName} (${server.name})` : server.name}
                  style={{
                    fontSize: 13.5,
                    color: enabled ? 'var(--hub-ink)' : 'var(--hub-ink-3)',
                  }}
                >
                  {server.config?.displayName || server.name}
                </span>
                {server.config?.displayName && server.config.displayName !== server.name ? (
                  <span
                    className="hub-mono hub-server-card-id-alias hub-truncate-tip"
                    data-tip={server.name}
                  >
                    {server.name}
                  </span>
                ) : (
                  <span className="hub-server-card-id-alias" aria-hidden="true" />
                )}
                <div className="hub-server-card-id-version" style={{ position: 'relative' }}>
                  {supportsReinstall ? (
                    packageVersion ? (
                      <button
                        type="button"
                        className={`hub-version-real-tag ${server.updateAvailable ? 'has-update' : ''} ${server.packageIsLatest ? '' : 'is-pinned'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowVersionPopover((value) => !value);
                        }}
                        title={`${server.packageName || t('server.packageVersion')}: ${packageVersion}${server.packageIsLatest ? ' (latest)' : ''}${server.updateAvailable && server.latestVersion ? ` · ${t('server.updateAvailable')}: ${server.latestVersion}` : ''}`}
                      >
                        <span className="ver-num">v{packageVersion}</span>
                        {server.updateAvailable && <span className="ver-up">↑</span>}
                        {server.packageIsLatest && <span className="ver-latest">latest</span>}
                      </button>
                    ) : server.version ? (
                      <button
                        type="button"
                        className="hub-tag min-w-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowVersionPopover((value) => !value);
                        }}
                        title={`${t('server.packageVersion')}: ${t('server.reportedWhileResolving', { defaultValue: '包版本探测中，当前显示服务端报告版本' })}`}
                        style={{ fontSize: 11, cursor: 'pointer' }}
                      >
                        <span className="truncate">v{server.version}</span>
                      </button>
                    ) : null
                  ) : (
                    displayedVersion && (
                      <span
                        className="hub-tag min-w-0"
                        title={`${t('server.reportedVersion')}: ${displayedVersion}`}
                        style={{ fontSize: 11 }}
                      >
                        <span className="truncate">v{displayedVersion}</span>
                      </span>
                    )
                  )}

                  {supportsReinstall && showVersionPopover && (
                    <div
                      ref={versionPopoverRef}
                      className="hub-server-version-popover hub-card"
                      onClick={(e) => e.stopPropagation()}
                      role="dialog"
                      aria-label={server.packageName || server.name}
                    >
                      {(() => {
                        const command = server.config?.command;
                        const latestPinSpec =
                          server.packageName && server.latestVersion
                            ? command === 'uvx'
                              ? `${server.packageName}==${server.latestVersion}`
                              : `${server.packageName}@${server.latestVersion}`
                            : undefined;
                        const checkedAt = server.latestVersionCheckedAt
                          ? new Date(server.latestVersionCheckedAt).toLocaleString()
                          : '—';
                        return (
                          <>
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-[13px] truncate" style={{ color: 'var(--hub-ink)' }}>
                                  {server.packageName || server.name}
                                </div>
                                <div className="text-[11px]" style={{ color: 'var(--hub-ink-3)' }}>
                                  {server.packageIsLatest
                                    ? t('server.packageSpecLatest', { defaultValue: '跟踪 latest（未锁定版本）' })
                                    : t('server.packageSpecPinned', { defaultValue: '已固定包版本' })}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="hub-icon-btn sm flex-shrink-0"
                                onClick={() => setShowVersionPopover(false)}
                                aria-label={t('app.closeButton')}
                              >
                                <X size={12} />
                              </button>
                            </div>

                            <div className="hub-version-detail-row">
                              <span style={{ color: 'var(--hub-ink-3)' }} title={t('server.packageVersion')}>{t('server.listColVersion')}</span>
                              <span className="hub-mono" style={{ color: 'var(--hub-ink)' }}>
                                {packageVersion ? `v${packageVersion}` : '—'}
                                {server.packageVersionSource && (
                                  <span style={{ color: 'var(--hub-ink-3)', fontSize: 10.5 }}>
                                    {' '}
                                    ({server.packageVersionSource === 'dist-info' ? 'Python dist-info' : 'package.json'})
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="hub-version-detail-row">
                              <span style={{ color: 'var(--hub-ink-3)' }}>{t('server.reportedVersion')}</span>
                              <span className="hub-mono truncate" title={server.version || ''}>
                                {server.version || '—'}
                              </span>
                            </div>
                            <div className="hub-version-detail-row">
                              <span style={{ color: 'var(--hub-ink-3)' }}>{t('server.latestVersionLabel', { defaultValue: '源上最新版本' })}</span>
                              <span className="hub-mono" style={{ color: server.updateAvailable ? 'var(--hub-warn)' : 'var(--hub-ok)' }}>
                                {server.latestVersion || '—'}{' '}
                                {server.latestVersion &&
                                  (server.updateAvailable
                                    ? `↑ ${t('server.updateAvailable')}`
                                    : t('server.latestIsCurrent', { defaultValue: '当前已是最新' }))}
                              </span>
                            </div>
                            <div className="hub-version-detail-row">
                              <span style={{ color: 'var(--hub-ink-3)' }}>{t('server.latestCheckedAt', { defaultValue: '最近检查时间' })}</span>
                              <span className="hub-mono">{checkedAt}</span>
                            </div>
                            <div className="text-[11px] mt-1.5 mb-2" style={{ color: 'var(--hub-ink-3)' }}>
                              {t('server.latestCheckSchedule', { defaultValue: '每 1 小时串行检查一次并缓存' })}
                              {server.instanceId ? ` · ID ${server.instanceId}` : ''}
                            </div>

                            {server.packagePinnedSpec && (
                              <div className="hub-version-pin-box">
                                <span className="hub-mono break-all">{server.packagePinnedSpec}</span>
                                <button
                                  type="button"
                                  className="hub-btn text-[11px]"
                                  onClick={(e) => handleCopySpec(e, server.packagePinnedSpec!, 'current')}
                                >
                                  {copiedSpecKey === 'current'
                                    ? t('common.copied', { defaultValue: '已复制' })
                                    : t('server.copySpec', { defaultValue: '复制包参数' })}
                                </button>
                              </div>
                            )}
                            {server.updateAvailable && latestPinSpec && latestPinSpec !== server.packagePinnedSpec && (
                              <div className="hub-version-pin-box mt-1.5" style={{ borderColor: 'var(--hub-warn)' }}>
                                <span className="hub-mono break-all">{latestPinSpec}</span>
                                <button
                                  type="button"
                                  className="hub-btn text-[11px]"
                                  onClick={(e) => handleCopySpec(e, latestPinSpec, 'latest')}
                                >
                                  {copiedSpecKey === 'latest'
                                    ? t('common.copied', { defaultValue: '已复制' })
                                    : t('server.copySpec', { defaultValue: '复制包参数' })}
                                </button>
                              </div>
                            )}

                            {isReinstalling && (
                              <div className="text-[11px] mt-2 text-right" style={{ color: 'var(--hub-warn)' }}>
                                {t('server.lifecycleRunning', { phase: lifecyclePhaseLabel(lifecyclePhase) })}
                              </div>
                            )}
                            <div className="flex flex-wrap justify-end gap-2 mt-2.5">
                              {canManage && onEdit && (
                                <button
                                  type="button"
                                  className="hub-btn text-[11.5px]"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShowVersionPopover(false);
                                    onEdit(server, 'runtime');
                                  }}
                                >
                                  {t('server.edit')}
                                </button>
                              )}
                              {canManage && onLifecycle && enabled && server.updateAvailable && server.latestVersion && server.latestVersion !== server.packageVersion && (
                                <button
                                  type="button"
                                  className="hub-btn primary text-[11.5px]"
                                  disabled={isReinstalling}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShowVersionPopover(false);
                                    void runLifecycleAction('upgrade', server.latestVersion);
                                  }}
                                >
                                  <DownloadCloud size={12} />
                                  {t('server.upgradeToVersion', { version: server.latestVersion })}
                                </button>
                              )}
                              {canManage && (onReinstall || onLifecycle) && enabled && (
                                <button
                                  type="button"
                                  className={`hub-btn text-[11.5px] ${!(onLifecycle && server.updateAvailable && server.latestVersion && server.latestVersion !== server.packageVersion) ? 'primary' : ''}`}
                                  disabled={isReinstalling}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShowVersionPopover(false);
                                    setShowReinstallDialog(true);
                                  }}
                                >
                                  <DownloadCloud size={12} />
                                  {t('server.reinstallRefresh', { defaultValue: '重新安装 / 刷新缓存' })}
                                </button>
                              )}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
                <div className="hub-server-card-id-mode">
                  {isStdioServer &&
                    (() => {
                      const meta = {
                        sandbox: {
                          label: t('server.sandboxTag', '隔离沙箱'),
                          title: t('server.sandboxTagTitle', '在 DinD 隔离沙箱容器中运行'),
                          style: {} as React.CSSProperties,
                          cls: 'hub-tag accent inline-flex items-center gap-1 flex-shrink-0',
                        },
                        general: {
                          label: t('server.sandboxGeneralTag', '通用沙箱'),
                          title: t('server.sandboxGeneralTagTitle', '在 DinD 通用沙箱容器中运行'),
                          style: {
                            color: 'var(--hub-accent)',
                            borderColor: 'var(--hub-accent)',
                          } as React.CSSProperties,
                          cls: 'hub-tag inline-flex items-center gap-1 flex-shrink-0',
                        },
                        shared: {
                          label: t('server.sandboxSharedTag', '共用容器'),
                          title: t('server.sandboxSharedTagTitle', '在共用容器池（Pool）中运行'),
                          style: {
                            color: 'var(--hub-accent)',
                            borderColor: 'var(--hub-accent)',
                            borderStyle: 'dashed',
                          } as React.CSSProperties,
                          cls: 'hub-tag inline-flex items-center gap-1 flex-shrink-0',
                        },
                        local: {
                          label: t('server.sandboxLocalTag', '本机容器'),
                          title: t('server.sandboxLocalTagTitle', '在 onehub 容器内本地运行'),
                          style: {} as React.CSSProperties,
                          cls: 'hub-tag muted inline-flex items-center gap-1 flex-shrink-0',
                        },
                      }[runtimeMode];
                      const fbMap: Record<string, string> = {
                        'pool-offline': t('server.fbPoolOffline', '共用池离线，已临时回退本机'),
                        'pool-unconfigured': t('server.fbPoolUnconfigured', '未配置 GeneralSandbox，已回退本机'),
                        staging: t('server.fbStaging', '文件暂存需在本地运行'),
                        proxy: t('server.fbProxy', '代理配置需在本地运行'),
                        'owner-grant': t('server.fbOwnerGrant', '权限授权需在本地运行'),
                        'runtime-disabled': t('server.fbRuntimeDisabled', '容器运行模式未启用'),
                      };
                      const fbText = server.runtimeFallback ? fbMap[server.runtimeFallback] || server.runtimeFallback : undefined;
                      return (
                        <span
                          className={meta.cls}
                          style={{
                            fontSize: 11,
                            ...meta.style,
                            ...(fbText ? { borderColor: 'var(--hub-warn, #d97706)' } : {}),
                          }}
                          data-tip={fbText ? `${meta.title} · ${fbText}` : meta.title}
                        >
                          {runtimeMode !== 'local' && <Box size={11} aria-hidden="true" />}
                          {meta.label}
                          {fbText ? ' *' : ''}
                        </span>
                      );
                    })()}
                </div>
              </div>
              <div className="hub-server-card-id-detail">
                {!server.requestScoped && server.config?.oauth?.identityMode === 'personal' && (
                  <PersonalOAuthControls serverName={server.name} enabled={enabled} />
                )}
                {enabled && server.recovery && (
                  <div className="text-xs" style={{ color: 'var(--hub-ink-3)' }}>
                    <div>
                      {server.recovery.nextAttemptAt
                        ? t('server.retryScheduled', {
                            time: new Date(server.recovery.nextAttemptAt).toLocaleTimeString(undefined, { hour12: false }),
                          })
                        : t('server.reconnecting')}
                    </div>
                    {server.recovery.lastAttemptAt && (
                      <div>
                        {t('server.lastRetry', {
                          count: server.recovery.attempts,
                          time: new Date(server.recovery.lastAttemptAt).toLocaleTimeString(undefined, { hour12: false }),
                        })}
                      </div>
                    )}
                  </div>
                )}
                {server.error && (
                  <div className="relative" ref={errorPopoverRef} style={{ alignSelf: 'flex-start' }}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowErrorPopover((v) => !v);
                      }}
                      className="text-[var(--hub-err)] hover:opacity-80 inline-flex items-center"
                      aria-label={t('server.viewErrorDetails')}
                    >
                      <AlertCircle size={14} />
                    </button>
                    {showErrorPopover && (
                      <div
                        className="absolute z-20 mt-1.5 hub-card"
                        style={{
                          left: 0,
                          top: '100%',
                          width: 460,
                          maxHeight: 320,
                          overflow: 'hidden',
                          boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div
                          className="flex items-center justify-between px-3 py-2"
                          style={{ borderBottom: '1px solid var(--hub-line-2)' }}
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className="text-[12px] font-medium"
                              style={{ color: 'var(--hub-err)' }}
                            >
                              {t('server.errorDetails')}
                            </span>
                            <button
                              onClick={handleCopyError}
                              className="hub-icon-btn sm"
                              title={t('common.copy')}
                            >
                              {copiedError ? (
                                <Check size={12} className="text-[var(--hub-ok)]" />
                              ) : (
                                <Copy size={12} />
                              )}
                            </button>
                          </div>
                          <button
                            onClick={() => setShowErrorPopover(false)}
                            className="hub-icon-btn sm"
                            aria-label={t('app.closeButton')}
                          >
                            <X size={12} />
                          </button>
                        </div>
                        <div
                          className="p-3 overflow-auto hub-mono"
                          style={{ maxHeight: 260, fontSize: 12 }}
                        >
                          <pre className="whitespace-pre-wrap break-words m-0" style={{ color: 'var(--hub-ink-2)' }}>
                            {server.error}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {isMcpApp && (
                  <div className="flex flex-wrap gap-1">
                    <span className="hub-tag accent flex-shrink-0" data-tip={t('server.mcpApp')}>
                      App
                    </span>
                  </div>
                )}
                {(!!server.config?.credentialTemplate?.length || (isStdioServer && serverHasStagingAdapter)) && (
                  <div className="flex flex-wrap items-center gap-1">
                    {!!server.config?.credentialTemplate?.length && (
                      <Link
                        className="hub-tag text-xs"
                        to={`/credentials?server=${encodeURIComponent(server.name)}`}
                        onClick={(event) => event.stopPropagation()}
                      >
                        {t('credentials.personalBadge')} · {t('credentials.manage')}
                      </Link>
                    )}
                    {isStdioServer && serverHasStagingAdapter && (
                      canManage ? (
                        <button
                          type="button"
                          className="hub-tag accent inline-flex items-center gap-1 text-xs cursor-pointer"
                          onClick={(event) => {
                            event.stopPropagation();
                            onEdit(server, 'runtime');
                          }}
                          title={t('server.stagingTitle')}
                        >
                          <Package size={11} aria-hidden="true" />
                          {t('server.stagingTitle')}: {serverStagingAdapter}
                        </button>
                      ) : (
                        <span className="hub-tag accent inline-flex items-center gap-1 text-xs">
                          <Package size={11} aria-hidden="true" />
                          {t('server.stagingTitle')}: {serverStagingAdapter}
                        </span>
                      )
                    )}
                  </div>
                )}
                {server.config?.description && (
                  <div
                    className="text-[11.5px] truncate hub-truncate-tip"
                    style={{ color: 'var(--hub-ink-3)' }}
                    data-tip={server.config.description}
                  >
                    {server.config.description}
                  </div>
                )}
                {getServerTagList(server).length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {getServerTagList(server).map((tag) => (
                      <span key={tag} className="hub-tag text-[11px]">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {serverLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {serverLinks.map(({ key, href, label, Icon }) => (
                      <a
                        key={key}
                        className="inline-flex items-center gap-1 text-[11.5px] hover:underline"
                        style={{ color: 'var(--hub-ink-2)' }}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={href}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Icon size={11} aria-hidden="true" />
                        {label}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Transport */}
          <div className="hub-server-card-transport-cell min-w-0">
            {server.config?.type ? (
              <span
                className="hub-tag hub-server-card-transport-tag"
                data-tip={transportLabel(t, server.config.type) ?? undefined}
              >
                {transportLabel(t, server.config.type)}
              </span>
            ) : (
              <span style={{ color: 'var(--hub-ink-3)', fontSize: 12 }}>—</span>
            )}
          </div>

          <div className="hub-server-card-visibility min-w-0" onClick={(e) => e.stopPropagation()}>
            {canManage && onVisibilityChange ? (
              <LoadingControl
                isLoading={isUpdatingVisibility}
                className="w-full"
                overlayStyle={{ borderRadius: 6 }}
              >
                <Select
                  value={visibility.value}
                  onChange={handleVisibilityChange}
                  disabled={isUpdatingVisibility}
                  size="sm"
                  className="w-full"
                  aria-label={t('server.visibility', 'Visibility')}
                  title={visibility.longLabel}
                  options={visibilityOptions}
                />
              </LoadingControl>
            ) : (
              <span
                className={`hub-server-card-visibility-badge inline-flex items-center rounded-md border px-2 py-0.5 text-[11.5px] ${visibility.className}`}
                title={visibility.longLabel}
              >
                {visibility.shortLabel}
              </span>
            )}
          </div>

          {/* Tools / Prompts / Resources counts */}
          {capabilitySummaries.map(({ key, icon: Icon, total, enabled: enabledCount, label }) => {
            const isEmpty = total === 0;
            const hasNew = key === 'tools' && newTools.length > 0;
            return (
              <span
                key={key}
                className={`hub-server-capability-stat hub-mono hub-num ${isEmpty ? 'is-empty' : ''} ${hasNew ? 'has-new' : ''}`}
                data-tip={
                  hasNew
                    ? `${label}: ${enabledCount}/${total} · ${t('server.newToolsCount', { count: newTools.length })}`
                    : `${label}: ${enabledCount}/${total}`
                }
              >
                <span className="text-[var(--hub-ink-3)]">
                  <CapabilityIcon icon={Icon} />
                </span>
                <span className="hub-server-capability-value">
                  {isEmpty ? '0' : `${enabledCount}/${total}`}
                </span>
              </span>
            );
          })}

          {/* Context Footprint stat */}
          {cost && cost.connected ? (
            <span
              className="hub-server-capability-stat hub-mono hub-num"
              data-tip={`${t('cost.exposed')} ${cost.exposed} / ${t('cost.gross')} ${cost.gross} · ${t('cost.estimate')}`}
            >
              <span className="text-[var(--hub-ink-3)]">Σ</span>
              <span className="hub-server-capability-value">
                {formatTokens(cost.exposed)}/{formatTokens(cost.gross)}
              </span>
            </span>
          ) : cost ? (
            <span className="hub-server-capability-stat hub-mono is-empty" data-tip={t('cost.notConnected')}>
              <span className="hub-server-capability-value">—</span>
            </span>
          ) : null}

          {/* Toggle switch */}
          <div className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <LoadingControl
              isLoading={isToggling}
              className="h-[18px] w-[30px]"
              overlayStyle={{
                borderRadius: 999,
                background: 'var(--hub-bg-2)',
              }}
              spinnerSize={10}
            >
              <Switch
                checked={enabled}
                onCheckedChange={handleToggle}
                disabled={isToggling || !canManage}
                size="compact"
                aria-label={`${t(enabled ? 'server.disable' : 'server.enable')} ${server.name}`}
              />
            </LoadingControl>
          </div>

          {/* Actions: MCP protocol version + more menu */}
          <div className="hub-server-card-actions">
            {!server.requestScoped &&
              server.config?.type !== 'openapi' &&
              server.config?.type !== 'graphql' && (
              <span className="hub-server-card-protocol hub-server-card-protocol-right" data-tip={t('server.protocolVersion')}>
                MCP Ver:{' '}
                {enabled && server.status === 'connected' && server.protocolVersion ? (
                  <span className="whitespace-nowrap">{server.protocolVersion}</span>
                ) : (
                  t('server.protocolVersionUnknown')
                )}
              </span>
            )}
            <div className="relative" ref={menuRef}>
            {canManage && (
              <button
                className="hub-icon-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowMenu((v) => !v);
                }}
                aria-label={t('common.moreActions')}
                aria-busy={isDuplicating}
              >
                {isDuplicating ? (
                  <RefreshCw size={14} className="animate-spin" />
                ) : (
                  <MoreHorizontal size={14} />
                )}
              </button>
            )}
            {canManage && showMenu && (
              <div
                className="absolute right-0 top-full mt-1 z-20 hub-card"
                style={{ minWidth: 160, padding: 4 }}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMenu(false);
                    onEdit(server);
                  }}
                  className="flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left"
                  style={{ color: 'var(--hub-ink)' }}
                >
                  <Edit3 size={13} /> {t('server.edit')}
                </button>
                {onDuplicate && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowMenu(false);
                      if (isDuplicating) return;
                      onDuplicate(server);
                    }}
                    disabled={isDuplicating}
                    aria-busy={isDuplicating}
                    className="flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{ color: 'var(--hub-ink)' }}
                  >
                    {isDuplicating ? (
                      <RefreshCw size={13} className="animate-spin" />
                    ) : (
                      <CopyPlus size={13} />
                    )}{' '}
                    {t('server.duplicate')}
                  </button>
                )}
                <button
                  onClick={handleCopyConfig}
                  className="flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left"
                  style={{ color: 'var(--hub-ink)' }}
                >
                  <Copy size={13} /> {t('server.copy')}
                </button>
                {onReload && (
                  <button
                    onClick={handleReload}
                    disabled={isReloading || isToggling || !enabled}
                    className="flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{ color: 'var(--hub-ink)' }}
                  >
                    <RefreshCw size={13} /> {t('server.reload')}
                  </button>
                )}
                {onReinstall && supportsReinstall && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowMenu(false);
                      if (!canManage || isReinstalling || !enabled) return;
                      setShowReinstallDialog(true);
                    }}
                    disabled={isReinstalling || isToggling || !enabled}
                    className="flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{ color: 'var(--hub-ink)' }}
                  >
                    <DownloadCloud size={13} /> {t('server.reinstall')}
                  </button>
                )}
                {supportsOAuthDisconnect && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowMenu(false);
                      if (!canManage || isDisconnectingOAuth) return;
                      setShowOAuthDisconnectDialog(true);
                    }}
                    disabled={isDisconnectingOAuth}
                    className="flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{ color: 'var(--hub-ink)' }}
                  >
                    <LogOut size={13} /> {t('server.disconnectOAuth')}
                  </button>
                )}
                <div style={{ height: 1, background: 'var(--hub-line-2)', margin: '4px 0' }} />
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMenu(false);
                    setShowDeleteDialog(true);
                  }}
                  className="flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left"
                  style={{ color: 'var(--hub-err)' }}
                >
                  <Trash2 size={13} /> {t('server.delete')}
                </button>
              </div>
            )}
            </div>
          </div>
        </div>

        {/* Expanded detail */}
        {expanded && (
          <div
            style={{
              borderTop: '1px solid var(--hub-line-2)',
              background: 'var(--hub-bg-2)',
              padding: '14px 16px 16px 38px',
            }}
          >
            {server.config?.description && (
              <section
                className="mb-3"
                aria-labelledby={`server-about-${server.name}`}
              >
                <h3
                  id={`server-about-${server.name}`}
                  className="text-[11px] font-medium tracking-wide uppercase"
                  style={{ color: 'var(--hub-ink-3)', marginBottom: 6 }}
                >
                  {t('server.description')}
                </h3>
                <p
                  className="text-[13px] leading-5 whitespace-pre-wrap break-words m-0"
                  style={{ color: 'var(--hub-ink-2)' }}
                >
                  {server.config.description}
                </p>
              </section>
            )}
            {/* Capability tabs + endpoint on same row */}
            <div className="flex items-center gap-1 mb-2 flex-wrap">
              {capabilitySummaries.map((tab) => {
                const active = expandedTab === tab.key;
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.key}
                    onClick={() => setExpandedTab(active ? null : tab.key)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] transition-colors hover:bg-[var(--hub-surface-hover)]"
                    style={{
                      background: active ? 'var(--hub-surface)' : 'transparent',
                      border: '1px solid ' + (active ? 'var(--hub-line)' : 'transparent'),
                      color: active ? 'var(--hub-ink)' : 'var(--hub-ink-2)',
                    }}
                  >
                    <CapabilityIcon icon={Icon} />
                    <span>{tab.label}</span>
                    <span className="hub-mono hub-num" style={{ color: 'var(--hub-ink-3)', fontSize: 11 }}>
                      {tab.total === 0 ? '0' : `${tab.enabled}/${tab.total}`}
                    </span>
                    {tab.key === 'tools' && newTools.length > 0 && (
                      <span className="hub-tag accent" title={t('server.newToolsCount', { count: newTools.length })}>
                        +{newTools.length}
                      </span>
                    )}
                  </button>
                );
              })}

              {/* Context cost tab */}
              {cost && cost.connected && (
                <button
                  onClick={() => setExpandedTab(expandedTab === 'cost' ? null : 'cost')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] transition-colors hover:bg-[var(--hub-surface-hover)]"
                  style={{
                    background: expandedTab === 'cost' ? 'var(--hub-surface)' : 'transparent',
                    border: '1px solid ' + (expandedTab === 'cost' ? 'var(--hub-line)' : 'transparent'),
                    color: expandedTab === 'cost' ? 'var(--hub-ink)' : 'var(--hub-ink-2)',
                  }}
                  title={t('cost.estimate')}
                >
                  <span style={{ color: 'var(--hub-ink-3)' }}>Σ</span>
                  <span>{t('cost.totalFootprint')}</span>
                  <span
                    className="hub-mono hub-num"
                    style={{ color: 'var(--hub-ink-3)', fontSize: 11 }}
                  >
                    {formatTokens(cost.exposed)}/{formatTokens(cost.gross)}
                  </span>
                </button>
              )}

              {/* Endpoint inline, pushed to the right */}
              <div className="ml-auto max-w-full flex-shrink-0 flex items-center justify-end gap-1.5 flex-wrap">
                <EndpointCopyMenu
                  url={serverEndpoint}
                  label={server.name}
                  prefix="/mcp/"
                  busy={tokenCopyBusy}
                  onCopyUrl={() => copyEndpoint(serverEndpoint)}
                  onCopyKeyUrl={() => startTokenCopy('key-url')}
                  onCopyBearerConfig={() => startTokenCopy('bearer-json')}
                  onOpenTemplates={() => void openTokenTemplates()}
                />
                <div className="hub-endpoint" style={{ height: 26 }}>
                  <div className="hub-endpoint-label">/openapi/</div>
                  <div
                    className="hub-endpoint-url"
                    title={serverOpenApiEndpoint}
                    style={{ maxWidth: 200 }}
                  >
                    {server.name}
                  </div>
                  <button
                    type="button"
                    className="hub-endpoint-copy"
                    onClick={(e) => {
                      e.stopPropagation();
                      void copyEndpoint(serverOpenApiEndpoint);
                    }}
                    title={t('common.copyOpenApiUrl')}
                  >
                    <Copy size={12} />
                  </button>
                </div>
              </div>
            </div>

            {/* Context Footprint breakdown */}
            {expandedTab === 'cost' && cost?.connected && (
              <div className="mt-2 space-y-1">
                {[...cost.items].sort((a, b) => b.cost - a.cost).map((item) => (
                  <div
                    key={`${item.kind}:${item.name}`}
                    className="flex items-center justify-between hub-mono"
                    style={{ fontSize: 11.5, color: item.enabled ? 'var(--hub-ink-2)' : 'var(--hub-ink-3)' }}
                  >
                    <span className="truncate">{item.name}</span>
                    <span className="hub-num flex-shrink-0">{formatTokens(item.cost)}</span>
                  </div>
                ))}
              </div>
            )}

            {expandedTab === 'tools' && server.tools && (
              <div className="space-y-3 mt-2">
                {newTools.length > 0 && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md"
                    style={{ background: 'var(--hub-accent-soft)', color: 'var(--hub-accent)', fontSize: 12 }}
                  >
                    <span>{t('server.newToolsSinceLastReview', { count: newTools.length })}</span>
                    <button
                      type="button"
                      className="hub-btn sm shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        acknowledgeNewTools();
                      }}
                    >
                      {t('server.markToolsSeen')}
                    </button>
                  </div>
                )}
                {server.tools.map((tool, index) => (
                  <ToolCard
                    key={index}
                    server={server.name}
                    tool={tool}
                    serverTags={getServerTagList(server)}
                    isNew={newToolSet.has(upstreamToolName(server.name, tool.name, nameSeparator))}
                    readOnly={!canManage}
                    isStdioServer={isStdioServer}
                    serverHasStagingAdapter={serverHasStagingAdapter}
                    serverStagingAdapter={serverStagingAdapter}
                    onConfigureServerStaging={canManage ? () => onEdit(server, 'runtime') : undefined}
                    onToggle={handleToolToggle}
                    onDescriptionUpdate={handleToolDescriptionUpdate}
                    onTagsUpdate={handleToolTagsUpdate}
                    onFileStagingUpdate={onRefresh}
                    cost={cost?.items.find((i) => i.kind === 'tool' && i.name === tool.name)?.cost}
                  />
                ))}
              </div>
            )}
            {expandedTab === 'prompts' && server.prompts && (
              <div className="space-y-3 mt-2">
                {server.prompts.map((prompt, index) => (
                  <PromptCard
                    key={index}
                    server={server.name}
                    prompt={prompt}
                    readOnly={!canManage}
                    onToggle={handlePromptToggle}
                    onDescriptionUpdate={handlePromptDescriptionUpdate}
                    cost={cost?.items.find((i) => i.kind === 'prompt' && i.name === prompt.name)?.cost}
                  />
                ))}
              </div>
            )}
            {expandedTab === 'resources' && server.resources && (
              <div className="mt-2">
                {server.resources.length === 0 ? (
                  <div className="text-sm" style={{ color: 'var(--hub-ink-3)' }}>
                    {t('builtinResources.noResources')}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {server.resources.map((resource, index) => (
                      <ResourceCard
                        key={`${resource.uri}-${index}`}
                        resource={resource}
                        readOnly={!canManage}
                        onToggle={handleResourceToggle}
                        onDescriptionUpdate={handleResourceDescriptionUpdate}
                        cost={cost?.items.find((i) => i.kind === 'resource' && i.name === resource.uri)?.cost}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <CopyClientConfigDialog
        isOpen={clientConfigTarget !== null}
        target={clientConfigTarget}
        onClose={() => setClientConfigTarget(null)}
      />

      <CopyTokenPickerDialog
        isOpen={tokenPickerMode !== null}
        onClose={() => setTokenPickerMode(null)}
        modeLabel={pickerModeLabel}
        targetLabel={serverEndpoint}
        tokens={copyTokens}
        initialTokenId={initialPickerTokenId}
        previewText={(token) =>
          buildTokenSnippet(tokenPickerMode || 'bearer-json', token)
        }
        resolveToken={resolveToken}
        onConfirm={async (tokenId, token, remember) => {
          if (remember) {
            localStorage.setItem(rememberStorageKey, tokenId);
          } else {
            localStorage.removeItem(rememberStorageKey);
          }
          const ok = await copyText(
            buildTokenSnippet(tokenPickerMode || 'bearer-json', token),
          );
          if (!ok) {
            showToast(t('common.copyFailed'), 'error');
            return;
          }
          showToast(t('common.copySuccess'), 'success');
        }}
      />

      <ServerTokenConfigDialog
        isOpen={tokenConfigOpen}
        onClose={() => setTokenConfigOpen(false)}
        serverName={server.name}
        endpointUrl={serverEndpoint}
        tokens={copyTokens}
        resolveToken={resolveToken}
        onCreateNewToken={async () => {
          const created = await createTokenKey();
          return { id: created.id, token: created.token };
        }}
      />

      <DeleteDialog
        isOpen={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        onConfirm={() => {
          onRemove(server.name);
          setShowDeleteDialog(false);
        }}
        serverName={server.name}
      />

      <ConfirmDialog
        isOpen={showReinstallDialog}
        onClose={() => setShowReinstallDialog(false)}
        onConfirm={() => {
          setShowReinstallDialog(false);
          handleReinstall();
        }}
        title={t('server.reinstall')}
        message={t('server.reinstallConfirm') || 'This will clear the package cache and re-download dependencies. The server will restart.'}
        confirmText={t('server.reinstall')}
        variant="warning"
      />

      <ConfirmDialog
        isOpen={showOAuthDisconnectDialog}
        onClose={() => setShowOAuthDisconnectDialog(false)}
        onConfirm={() => {
          setShowOAuthDisconnectDialog(false);
          handleOAuthDisconnect();
        }}
        title={t('server.disconnectOAuth')}
        message={t('server.disconnectOAuthConfirm') || 'This will revoke stored OAuth credentials where supported and require authorization again.'}
        confirmText={t('server.disconnectOAuth')}
        variant="warning"
      />
    </>
  );
};

export default ServerCard;
