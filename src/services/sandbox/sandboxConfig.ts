import { createHash, createHmac } from 'node:crypto';
import { JWT_SECRET } from '../../config/jwt.js';
import type {
  SandboxProfile,
  ServerConfig,
  ServerRuntimeMode,
  StdioRuntimeMode,
} from '../../types/index.js';
import { usesStdioTransport } from '../../utils/serverConfigValidation.js';
import { hasCredentialTemplate } from '../../utils/credentialTemplate.js';
import { hasStagedTools } from '../fileStaging/adapter.js';
import { getCachedSystemConfig } from '../../utils/systemConfigCache.js';

export const SANDBOX_CONTAINER_PORT = 8000;

export const SANDBOX_DEFAULT_ENV: Record<string, string> = {
  npm_config_registry: 'https://registry.npmmirror.com',
  UV_DEFAULT_INDEX: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  PIP_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  PLAYWRIGHT_DOWNLOAD_HOST: 'https://npmmirror.com/mirrors/playwright',
  PLAYWRIGHT_MCP_SANDBOX: 'false',
};

export const SANDBOX_LABEL_MANAGED = 'onehub.sandbox';
export const SANDBOX_LABEL_SERVER = 'onehub.server';
export const SANDBOX_LABEL_KIND = 'onehub.kind';
export const SANDBOX_LABEL_CONFIG_HASH = 'onehub.config-hash';
export const SANDBOX_LABEL_PROFILE = 'onehub.profile';

export const GENERAL_NETWORK_NAME = 'onehub-sb-general';

export interface SandboxSettings {
  enabled: boolean;
  dockerHost: string;
  image: string;
  host: string;
  defaultMemoryMb: number;
  defaultCpus: number;
  pidsLimit: number;
  defaultEnabled: boolean;
  startTimeoutMs: number;
  maxMemoryMb: number;
  defaultMode?: StdioRuntimeMode;
  fallbackToLocalOnPoolOffline?: boolean;
  useMcpProxyFallback?: boolean;
}

const readBoolean = (name: string, fallback: boolean): boolean => {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw);
};

const readPositiveInt = (name: string, fallback: number, min = 1, max = 65536): number => {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) {
    return fallback;
  }
  return value;
};

const readPositiveFloat = (name: string, fallback: number, min = 0.1, max = 64): number => {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) return fallback;
  return value;
};

const legacyDefaultMode = (): StdioRuntimeMode => {
  const raw = process.env.MCP_SANDBOX_DEFAULT?.trim().toLowerCase();
  if (raw) return ['1', 'true', 'yes', 'on'].includes(raw) ? 'sandbox' : 'local';
  return 'shared';
};

export const resolveSandboxSettings = (): SandboxSettings => {
  const host = (process.env.MCP_SANDBOX_HOST?.trim() || 'onehub-dind')
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const sr = getCachedSystemConfig()?.stdioRuntime;
  return {
    enabled: sr?.enabled ?? readBoolean('MCP_SANDBOX_ENABLED', false),
    dockerHost:
      process.env.MCP_SANDBOX_DOCKER_HOST?.trim() || 'unix:///var/run/onehub-dind/docker.sock',
    image:
      sr?.defaultImage?.trim() ||
      process.env.MCP_SANDBOX_IMAGE?.trim() ||
      'ghcr.io/ljq29/onehub-sandbox:latest',
    host,
    defaultMemoryMb: sr?.defaultMemoryMb ?? readPositiveInt('MCP_SANDBOX_DEFAULT_MEMORY_MB', 512, 32, 65536),
    defaultCpus: sr?.defaultCpus ?? readPositiveFloat('MCP_SANDBOX_DEFAULT_CPUS', 1, 0.1, 64),
    pidsLimit: sr?.pidsLimit ?? readPositiveInt('MCP_SANDBOX_PIDS_LIMIT', 256, 16, 65536),
    defaultEnabled: readBoolean('MCP_SANDBOX_DEFAULT', false),
    startTimeoutMs:
      sr?.startTimeoutMs ?? readPositiveInt('MCP_SANDBOX_START_TIMEOUT_MS', 60_000, 1000, 600_000),
    maxMemoryMb: sr?.maxMemoryMb ?? readPositiveInt('MCP_SANDBOX_MAX_MEMORY_MB', 0, 0, 1_048_576),
    defaultMode: sr?.defaultMode ?? legacyDefaultMode(),
    fallbackToLocalOnPoolOffline: sr?.fallbackToLocalOnPoolOffline ?? true,
    useMcpProxyFallback:
      process.env.MCP_SANDBOX_USE_MCP_PROXY?.trim().toLowerCase() === 'true',
  };
};

export const mergeLiveSandboxSettings = (base: SandboxSettings): SandboxSettings => {
  const sr = getCachedSystemConfig()?.stdioRuntime;
  return {
    ...base,
    ...(sr?.enabled !== undefined ? { enabled: sr.enabled } : {}),
    ...(sr?.defaultMemoryMb !== undefined ? { defaultMemoryMb: sr.defaultMemoryMb } : {}),
    ...(sr?.defaultCpus !== undefined ? { defaultCpus: sr.defaultCpus } : {}),
    ...(sr?.pidsLimit !== undefined ? { pidsLimit: sr.pidsLimit } : {}),
    ...(sr?.startTimeoutMs !== undefined ? { startTimeoutMs: sr.startTimeoutMs } : {}),
    ...(sr?.defaultMode !== undefined ? { defaultMode: sr.defaultMode } : {}),
    ...(sr?.fallbackToLocalOnPoolOffline !== undefined
      ? { fallbackToLocalOnPoolOffline: sr.fallbackToLocalOnPoolOffline }
      : {}),
    ...(sr?.defaultImage ? { image: sr.defaultImage } : {}),
  };
};

export const isSandboxRuntimeEnabled = (settings = resolveSandboxSettings()): boolean =>
  settings.enabled;

export const isGeneralSandboxConfigured = (): boolean => {
  const raw = process.env.MCP_GENERAL_SANDBOX?.trim().toLowerCase() || '';
  return Boolean(raw) && !['false', '0', 'no', 'off'].includes(raw);
};

export const getSharedPoolToken = (): string =>
  (process.env.MCP_SHARED_POOL_TOKEN || process.env.GENERAL_SANDBOX_TOKEN || '').trim();

let poolAvailabilityProvider: (() => boolean) | null = null;
export const registerPoolAvailabilityProvider = (provider: (() => boolean) | null): void => {
  poolAvailabilityProvider = provider;
};

export type ContainerRuntimeMode = SandboxProfile;
export type SandboxFallbackReason =
  | 'runtime-disabled'
  | 'not-stdio'
  | 'staging'
  | 'proxy'
  | 'owner-grant'
  | 'pool-unconfigured'
  | 'pool-offline'
  | 'pool-offline-strict';

export type SandboxDecision =
  | {
      enabled: true;
      profile: ContainerRuntimeMode;
      mode: ContainerRuntimeMode;
      useAgent: boolean;
    }
  | {
      enabled: false;
      mode: StdioRuntimeMode;
      reason:
        | SandboxFallbackReason
        | 'config-disabled';
      fallback?: string;
    };

export const resolveSandboxProfileOption = (config: ServerConfig): StdioRuntimeMode => {
  const option = config.sandbox;
  if (typeof option === 'object' && option !== null && option.profile) {
    return option.profile;
  }
  return 'sandbox';
};

export const resolveSandboxDecision = (
  config: ServerConfig,
  settings: SandboxSettings = resolveSandboxSettings(),
): SandboxDecision => {
  const option = config.sandbox;
  let requested: StdioRuntimeMode;
  if (option === false) requested = 'local';
  else if (option === true || (typeof option === 'object' && option !== null)) {
    requested = resolveSandboxProfileOption(config);
  } else {
    requested = settings.defaultMode ?? 'shared';
  }

  if (requested === 'local') {
    return { enabled: false, mode: 'local', reason: 'config-disabled' };
  }

  const fallbackLocal = (reason: SandboxFallbackReason): SandboxDecision => ({
    enabled: false,
    mode: 'local',
    reason,
    fallback: reason,
  });

  if (!settings.enabled) return fallbackLocal('runtime-disabled');
  if (!usesStdioTransport(config) || !config.command) {
    return { enabled: false, mode: 'local', reason: 'not-stdio' };
  }
  if (config.staging || hasStagedTools(config)) return fallbackLocal('staging');
  if (config.proxy) return fallbackLocal('proxy');
  if (config.requiresStdioOwnerGrant === true) return fallbackLocal('owner-grant');

  if (requested === 'shared') {
    if (!isGeneralSandboxConfigured()) {
      return { enabled: false, mode: 'local', reason: 'pool-unconfigured', fallback: 'pool-unconfigured' };
    }
    const poolAvailable = poolAvailabilityProvider ? poolAvailabilityProvider() : false;
    if (!poolAvailable) {
      if (settings.fallbackToLocalOnPoolOffline !== false) {
        return { enabled: false, mode: 'local', reason: 'pool-offline', fallback: 'pool-offline' };
      }
      return {
        enabled: false,
        mode: 'shared',
        reason: 'pool-offline-strict',
        fallback: 'pool-offline-strict',
      };
    }
  }

  const useAgent = !(
    settings.useMcpProxyFallback &&
    !hasCredentialTemplate(config) &&
    requested !== 'shared'
  );
  return { enabled: true, profile: requested, mode: requested, useAgent };
};

export const shouldRunInSandbox = (
  config: ServerConfig,
  settings: SandboxSettings = resolveSandboxSettings(),
): boolean => resolveSandboxDecision(config, settings).enabled;

export const resolveEffectiveRuntimeMode = (
  config: ServerConfig,
  settings: SandboxSettings = resolveSandboxSettings(),
): ServerRuntimeMode => resolveSandboxDecision(config, settings).mode;

export const sandboxAuthToken = (serverName: string): string =>
  createHmac('sha256', JWT_SECRET).update(`onehub:sandbox-token:${serverName}`).digest('hex');

export const sandboxAgentToken = (serverName: string): string =>
  createHmac('sha256', JWT_SECRET).update(`onehub:agent-token:${serverName}`).digest('hex');

export const sandboxSlug = (serverName: string): string => {
  const ascii =
    serverName
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'server';
  const hash = createHash('sha256').update(serverName).digest('hex').slice(0, 8);
  return `${ascii}-${hash}`;
};

export const sandboxHomeVolumeName = (serverName: string): string =>
  `onehub-sandbox-home-${sandboxSlug(serverName)}`;

export const sandboxDataVolumeName = (serverName: string): string =>
  `onehub-sandbox-data-${sandboxSlug(serverName)}`;

export interface SandboxContainerSpec {
  serverName: string;
  profile: ContainerRuntimeMode;
  useAgent: boolean;
  image: string;
  memoryMb: number;
  cpus: number;
  pidsLimit: number;
  authToken: string;
  containerName: string;
  networkName: string;
  volumeName: string;
  dataVolumeName: string;
  configHash: string;
  createConfig: Record<string, unknown>;
  networkLabels: Record<string, string>;
  volumeLabels: Record<string, string>;
  dataVolumeLabels: Record<string, string>;
}

export const buildSandboxSpec = (
  serverName: string,
  config: ServerConfig,
  settings: SandboxSettings,
  env: Record<string, string> = {},
): SandboxContainerSpec => {
  const override =
    typeof config.sandbox === 'object' && config.sandbox !== null ? config.sandbox : {};
  const profile: ContainerRuntimeMode =
    override.profile === 'general' || override.profile === 'shared' ? override.profile : 'sandbox';
  const useAgent = !(
    settings.useMcpProxyFallback &&
    !hasCredentialTemplate(config) &&
    profile !== 'shared'
  );
  const image = override.image?.trim() || settings.image;
  const memoryMb = override.memoryMb ?? settings.defaultMemoryMb;
  const cpus = override.cpus ?? settings.defaultCpus;

  const slug = sandboxSlug(serverName);
  const containerName = profile === 'general' ? `onehub-general-${slug}` : `onehub-sandbox-${slug}`;
  const networkName = profile === 'general' ? GENERAL_NETWORK_NAME : `onehub-sb-${slug}`;
  const volumeName = sandboxHomeVolumeName(serverName);
  const dataVolumeName = sandboxDataVolumeName(serverName);

  const baseEnvEntries: Record<string, string> = { ...SANDBOX_DEFAULT_ENV };
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && key.trim().length > 0) baseEnvEntries[key] = value;
  }

  let authToken = sandboxAuthToken(serverName);
  let containerEnv: Record<string, string>;
  let command: unknown;
  const workingDir = '/home/mcp';
  const user = useAgent ? '0:0' : '1000:1000';
  const mounts: Array<Record<string, unknown>> = [
    { Type: 'volume', Source: volumeName, Target: '/home/mcp' },
  ];

  if (useAgent) {
    authToken = sandboxAgentToken(serverName);
    containerEnv = {
      ...SANDBOX_DEFAULT_ENV,
      AGENT_PORT: String(SANDBOX_CONTAINER_PORT),
      AGENT_TOKEN: authToken,
      AGENT_MAX_PROCESSES: '50',
      AGENT_DATA_DIR: '/data',
      AGENT_HOME_DIR: '/home/mcp',
    };
    command = undefined;
    mounts.push({ Type: 'volume', Source: dataVolumeName, Target: '/data' });
  } else {
    const commandBin = (config.command ?? '').trim();
    const args = (config.args ?? []).map((arg) => String(arg));
    containerEnv = baseEnvEntries;
    command = [
      '--transport',
      'streamablehttp',
      '--host',
      '0.0.0.0',
      '--port',
      String(SANDBOX_CONTAINER_PORT),
      '--stateless',
      '--pass-environment',
      '--auth-bearer-token',
      authToken,
      '--allowed-host',
      `${settings.host}:*`,
      '--',
      commandBin,
      ...args,
    ];
  }

  const hashInput = useAgent
    ? JSON.stringify({ runtime: 'agent-v1', profile, image, memoryMb, cpus, pidsLimit: settings.pidsLimit })
    : JSON.stringify({
        runtime: 'mcp-proxy-v1',
        profile,
        image,
        memoryMb,
        cpus,
        pidsLimit: settings.pidsLimit,
        command,
        containerEnv: Object.fromEntries(
          Object.entries(containerEnv).sort(([a], [b]) => a.localeCompare(b)),
        ),
        authToken,
      });
  const configHash = createHash('sha256').update(hashInput).digest('hex').slice(0, 16);

  const managedLabels = {
    [SANDBOX_LABEL_MANAGED]: '1',
    [SANDBOX_LABEL_SERVER]: serverName,
  };
  const volumeLabels = { ...managedLabels, [SANDBOX_LABEL_KIND]: 'home' };
  const dataVolumeLabels = { ...managedLabels, [SANDBOX_LABEL_KIND]: 'data' };
  const networkLabels: Record<string, string> =
    profile === 'general'
      ? {
          [SANDBOX_LABEL_MANAGED]: '1',
          [SANDBOX_LABEL_KIND]: 'network',
          'onehub.scope': 'general',
        }
      : { ...managedLabels, [SANDBOX_LABEL_KIND]: 'network' };
  const containerLabels = {
    ...managedLabels,
    [SANDBOX_LABEL_KIND]: 'container',
    [SANDBOX_LABEL_PROFILE]: profile,
    [SANDBOX_LABEL_CONFIG_HASH]: configHash,
  };

  const memoryBytes = memoryMb * 1024 * 1024;
  const hostConfig: Record<string, unknown> = {
    Memory: memoryBytes,
    MemorySwap: memoryBytes,
    NanoCpus: Math.round(cpus * 1e9),
    PidsLimit: settings.pidsLimit,
    ShmSize: 256 * 1024 * 1024,
    CapDrop: ['ALL'],
    ...(useAgent ? { CapAdd: ['CHOWN', 'KILL', 'SETUID', 'SETGID'] } : {}),
    SecurityOpt: ['no-new-privileges:true'],
    ReadonlyRootfs: profile !== 'general' && profile !== 'shared',
    ...(profile !== 'general' && profile !== 'shared'
      ? { Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=256m' } }
      : {}),
    NetworkMode: networkName,
    PortBindings: { [`${SANDBOX_CONTAINER_PORT}/tcp`]: [{ HostPort: '' }] },
    Mounts: mounts,
    AutoRemove: false,
  };

  const createConfig = {
    Image: image,
    ...(command !== undefined ? { Cmd: command } : {}),
    ...(useAgent
      ? { Entrypoint: ['/usr/bin/tini', '--', 'node', '/opt/onehub-agent/agent.cjs'] }
      : {}),
    Env: Object.entries(containerEnv).map(([key, value]) => `${key}=${value}`),
    WorkingDir: workingDir,
    User: user,
    ExposedPorts: { [`${SANDBOX_CONTAINER_PORT}/tcp`]: {} },
    Labels: containerLabels,
    HostConfig: hostConfig,
  };

  return {
    serverName,
    profile,
    useAgent,
    image,
    memoryMb,
    cpus,
    pidsLimit: settings.pidsLimit,
    authToken,
    containerName,
    networkName,
    volumeName,
    dataVolumeName,
    configHash,
    createConfig,
    networkLabels,
    volumeLabels,
    dataVolumeLabels,
  };
};
