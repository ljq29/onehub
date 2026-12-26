import crypto from 'node:crypto';
import { getServerDao, getSystemConfigDao } from '../../dao/index.js';
import type {
  ServerConfig,
  ServerLifecycleAction,
  ServerLifecycleOperationDto,
  ServerLifecycleOperationStatus,
  StartServerLifecycleRequest,
} from '../../types/index.js';
import { hasCredentialTemplate } from '../../utils/credentialTemplate.js';
import {
  buildPinnedPackageSpec,
  clearRunnerCache,
  resolveRunnerPackageSpec,
  supportsCacheRefresh,
} from '../../utils/cacheUtils.js';
import { logger } from '../../utils/logger.js';
import { summarizeErrorForLogging } from '../../utils/serialization.js';
import { withReplicaLock } from '../replicaLock.js';
import { runOutsideDatabaseTransaction } from '../../db/transactionContext.js';
import { getPoolRegistry } from './sharedPool.js';
import { getSharedPoolToken, resolveSandboxDecision } from './sandboxConfig.js';
import { ensureSandbox, releaseSandbox, removeSandbox } from './sandboxManager.js';
import {
  commitAgentLifecycle,
  getAgentLifecycle,
  rollbackAgentLifecycle,
  clearAgentCache,
  agentSupportsLifecycleV2,
  legacyClearNpxOnRunner,
  startAgentLifecycle,
  type AgentLifecycleSnapshot,
} from './agentLifecycleClient.js';
import {
  createServerLifecycleGuard,
  isServerLifecycleBusy,
  updateServerLifecycleGuard,
} from './lifecycleGuard.js';

export class ServerLifecycleError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = 'ServerLifecycleError';
  }
}

const VALID_ACTIONS = new Set<ServerLifecycleAction>([
  'install',
  'upgrade',
  'reinstall',
  'pause',
  'resume',
  'uninstall',
  'restart',
  'rebuild-sandbox',
]);

const operations = new Map<string, ServerLifecycleOperationDto>();
const runningTasks = new Map<string, Promise<void>>();
const internalContexts = new Map<
  string,
  { token: string; baseUrl: string; agentOperationId?: string }
>();

const getRuntime = () => import('../mcpService.js');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const cloneDto = (dto: ServerLifecycleOperationDto): ServerLifecycleOperationDto => ({
  ...dto,
  logs: [...dto.logs],
});

const patchOperation = (
  id: string,
  patch: Partial<ServerLifecycleOperationDto>,
): ServerLifecycleOperationDto => {
  const current = operations.get(id);
  if (!current) throw new Error(`Lifecycle operation ${id} disappeared`);
  const next = { ...current, ...patch };
  operations.set(id, next);
  updateServerLifecycleGuard(next.serverName, { status: next.status, phase: next.phase });
  return next;
};

const finishOperation = (
  id: string,
  status: ServerLifecycleOperationStatus,
  patch: Partial<ServerLifecycleOperationDto> = {},
): ServerLifecycleOperationDto =>
  patchOperation(id, { status, phase: 'done', finishedAt: Date.now(), ...patch });

const pruneOperations = (): void => {
  if (operations.size <= 200) return;
  const sorted = [...operations.values()].sort((a, b) => a.startedAt - b.startedAt);
  for (const op of sorted.slice(0, Math.max(0, operations.size - 200))) {
    if (op.finishedAt) {
      operations.delete(op.id);
      internalContexts.delete(op.id);
      runningTasks.delete(op.id);
    }
  }
};

const buildAgentEnv = async (config: ServerConfig): Promise<Record<string, string>> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(config.env ?? {})) {
    if (typeof value === 'string') env[key] = value;
  }
  const systemConfig = await getSystemConfigDao().get().catch(() => null);
  const command = config.command;
  if (
    systemConfig?.install?.pythonIndexUrl &&
    (command === 'uvx' || command === 'uv' || command === 'python')
  ) {
    env.UV_DEFAULT_INDEX = systemConfig.install.pythonIndexUrl;
  }
  if (
    systemConfig?.install?.npmRegistry &&
    (command === 'npm' ||
      command === 'npx' ||
      command === 'pnpm' ||
      command === 'yarn' ||
      command === 'node')
  ) {
    env.npm_config_registry = systemConfig.install.npmRegistry;
  }
  return env;
};

const pollAgentOperation = async (
  id: string,
  baseUrl: string,
  token: string,
  operationId: string,
  targets: Array<AgentLifecycleSnapshot['status']>,
  timeoutMs: number,
): Promise<AgentLifecycleSnapshot> => {
  const deadline = Date.now() + timeoutMs;
  let last: AgentLifecycleSnapshot | undefined;
  while (Date.now() < deadline) {
    const current = await getAgentLifecycle(baseUrl, token, operationId).catch(() => undefined);
    if (current) {
      last = current;
      patchOperation(id, { phase: current.phase, logs: current.logs.slice(-40) });
      if (targets.includes(current.status)) return current;
    }
    await sleep(350);
  }
  throw new Error(
    `Timed out waiting for sandbox agent lifecycle operation (${last?.status || 'unknown'} / ${last?.phase || 'unknown'})`,
  );
};

const reconnectAndVerify = async (
  serverName: string,
  config: ServerConfig,
  options?: { targetVersion?: string },
): Promise<{ ok: boolean; version?: string; message?: string }> => {
  const mcp = await getRuntime();
  await mcp.reconnectServer(serverName, undefined, { bypassLifecycleGuard: true });
  await mcp.waitForServerConnect(serverName, 45_000);
  const info = mcp.getServerByName(serverName);
  const lazyOk = hasCredentialTemplate(config) || config.startOnDemand === true;
  const healthy = Boolean(info && (info.status === 'connected' || lazyOk));
  let version = info?.packageVersion;
  let probedVersion: string | undefined;
  let versionError: string | undefined;

  const transport = info?.transport as
    | {
        getProcessSnapshot?: () => Promise<
          { packageVersion?: string; packageVersionSource?: string } | undefined
        >;
      }
    | undefined;
  if (info && typeof transport?.getProcessSnapshot === 'function') {
    for (let attempt = 0; attempt < 3 && !probedVersion; attempt += 1) {
      if (attempt > 0) await sleep(1200);
      const snapshot = await transport.getProcessSnapshot().catch(() => undefined);
      if (snapshot?.packageVersion) {
        probedVersion = snapshot.packageVersion;
        version = snapshot.packageVersion;
        info.packageVersion = snapshot.packageVersion;
        if (snapshot.packageVersionSource) info.packageVersionSource = snapshot.packageVersionSource;
        const spec = resolveRunnerPackageSpec(config.command ?? '', config.args ?? []);
        if (spec?.packageName && config.command) {
          info.packageName = spec.packageName;
          info.packagePinnedSpec = buildPinnedPackageSpec(
            config.command,
            spec.packageName,
            snapshot.packageVersion,
          );
        }
      }
    }
  }

  if (options?.targetVersion && probedVersion && probedVersion !== options.targetVersion) {
    versionError = `Expected package version ${options.targetVersion} but running ${probedVersion}`;
  }
  const ok = healthy && !versionError;
  return {
    ok,
    ...(version ? { version } : {}),
    ...(!ok
      ? {
          message: !healthy
            ? info?.error || 'Upstream server failed to connect after switch'
            : versionError,
        }
      : {}),
  };
};

const rollbackInnerOperation = async (
  serverName: string,
  config: ServerConfig,
  baseUrl: string,
  token: string,
  agentOperationId: string | undefined,
  failReason: string,
  prevVersion: string | undefined,
): Promise<{ restoredOk: boolean }> => {
  const mcp = await getRuntime();
  await mcp.clearLifecycleRefreshWindows(serverName);
  mcp.clearOneShotPackageSpec(serverName);
  if (agentOperationId) {
    await rollbackAgentLifecycle(baseUrl, token, agentOperationId, failReason).catch((error) => {
      logger.warn('Lifecycle rollback call failed', { serverName, error });
    });
  }
  // For uvx there is no _npx directory backup; spawn the previous version once with
  // a pinned package spec so uv picks the retained old environment. For npx the agent
  // restores the exact original _npx directory, which original args reuse directly.
  if (config.command === 'uvx' && prevVersion) {
    const pkgSpec = resolveRunnerPackageSpec(config.command, config.args || []);
    if (pkgSpec?.packageName) {
      mcp.queueOneShotPackageSpec(
        serverName,
        buildPinnedPackageSpec('uvx', pkgSpec.packageName, prevVersion),
      );
    }
  }
  await mcp.drainServerRuntimesAsync(serverName).catch(() => undefined);
  const restored = await reconnectAndVerify(serverName, config).catch(() => ({ ok: false }));
  return { restoredOk: restored.ok };
};

const runInnerLifecycle = async (
  id: string,
  config: ServerConfig,
  baseUrl: string,
  token: string,
  agentEnv: Record<string, string>,
): Promise<ServerLifecycleOperationDto> => {
  const current = operations.get(id)!;
  const mcp = await getRuntime();
  const command = config.command || '';
  const args = config.args || [];
  const prevVersion = mcp.getServerByName(current.serverName)?.packageVersion;
  const isV2 = await agentSupportsLifecycleV2(baseUrl, token);

  if (isV2) {
    const agentAction =
      current.action === 'install'
        ? 'upgrade'
        : (current.action as 'upgrade' | 'reinstall' | 'uninstall');
    patchOperation(id, {
      phase: 'prefetching',
      legacyFallback: false,
      message: 'Sandbox agent is prefetching package before touching the running process',
    });
    const started = await startAgentLifecycle(baseUrl, token, {
      action: agentAction,
      serverName: current.serverName,
      command,
      args,
      env: agentEnv,
      ...(current.targetVersion ? { targetVersion: current.targetVersion } : {}),
      ...(prevVersion ? { previousVersion: prevVersion } : {}),
    });
    internalContexts.set(id, { token, baseUrl, agentOperationId: started.operation.id });

    if (agentAction === 'uninstall') {
      const done = await pollAgentOperation(
        id,
        baseUrl,
        token,
        started.operation.id,
        ['succeeded', 'failed'],
        180_000,
      );
      if (done.status !== 'succeeded') throw new Error(done.error || 'Sandbox agent uninstall failed');
      await mcp.drainServerRuntimesAsync(current.serverName);
      await mcp.toggleServerStatus(current.serverName, false);
      return finishOperation(id, 'succeeded', {
        message: 'Package cache removed and server disabled; container and personal data kept',
      });
    }

    const ready = await pollAgentOperation(
      id,
      baseUrl,
      token,
      started.operation.id,
      ['awaiting-verify', 'failed', 'rolled-back'],
      240_000,
    );
    if (ready.status === 'failed') {
      return finishOperation(id, 'failed', {
        error: ready.error || 'Package prefetch failed before switch',
        message: 'Prefetch failed before stopping the old process; running server was left untouched.',
        logs: ready.logs,
      });
    }
    if (ready.status === 'rolled-back') {
      return finishOperation(id, 'rolled-back', {
        error: ready.error || 'Operation rolled back',
        logs: ready.logs,
      });
    }

    if (ready.uvxRefresh && command === 'uvx') {
      mcp.beginLifecycleUvRefreshWindow(current.serverName, 120_000);
    }
    patchOperation(id, {
      phase: 'verifying',
      message: 'Switching to refreshed package and verifying MCP handshake',
    });
    await mcp.drainServerRuntimesAsync(current.serverName);
    const verified = await reconnectAndVerify(current.serverName, config, {
      ...(current.targetVersion ? { targetVersion: current.targetVersion } : {}),
    });
    if (verified.ok) {
      await commitAgentLifecycle(baseUrl, token, started.operation.id).catch((error) => {
        logger.warn('Lifecycle commit after successful verification failed', { error });
      });
      return finishOperation(id, 'succeeded', {
        previousVersion: prevVersion,
        currentVersion: verified.version,
        message: `Package upgraded without restarting the sandbox container (${prevVersion || '?'} -> ${verified.version || 'unknown'})`,
      });
    }

    const failReason = verified.message || 'New package failed MCP verification';
    const { restoredOk } = await rollbackInnerOperation(
      current.serverName,
      config,
      baseUrl,
      token,
      started.operation.id,
      failReason,
      prevVersion,
    );
    return finishOperation(id, 'rolled-back', {
      error: failReason,
      ...(prevVersion ? { currentVersion: prevVersion } : {}),
      message: restoredOk
        ? `Upgrade failed verification (${failReason}); rolled back to previous version ${prevVersion || ''}.`
        : `Upgrade failed verification (${failReason}); rollback attempted, reconnect needs attention.`,
    });
  }

  // Legacy agent: never delete container or volumes. Personal caches are cleaned by
  // a per-principal self-clean wrapper on the next spawn (runs as the child's own UID).
  patchOperation(id, {
    phase: 'stopping',
    legacyFallback: true,
    message: 'Stopping MCP child processes inside the existing container',
  });
  await mcp.drainServerRuntimesAsync(current.serverName);
  patchOperation(id, {
    phase: 'cleaning',
    message: 'Clearing package cache inside the existing container',
  });
  if (command === 'npx') {
    if (current.action === 'uninstall') {
      await legacyClearNpxOnRunner(baseUrl, token, args);
    } else {
      mcp.beginNpxSelfCleanWindow(current.serverName);
      await legacyClearNpxOnRunner(baseUrl, token, args);
    }
  } else if (command === 'uvx' && current.action !== 'uninstall') {
    mcp.beginLifecycleUvRefreshWindow(current.serverName, 120_000);
  }

  if (current.action === 'uninstall') {
    await mcp.toggleServerStatus(current.serverName, false);
    return finishOperation(id, 'succeeded', {
      message: 'Removed package cache and disabled server; container and personal data kept',
    });
  }

  patchOperation(id, { phase: 'verifying', message: 'Reconnecting in the existing container' });
  const verified = await reconnectAndVerify(current.serverName, config, {
    ...(current.targetVersion && command === 'npx' ? { targetVersion: current.targetVersion } : {}),
  });
  if (verified.ok) {
    return finishOperation(id, 'succeeded', {
      previousVersion: prevVersion,
      currentVersion: verified.version,
      message: `Refreshed package without restarting the sandbox container (${prevVersion || '?'} -> ${verified.version || 'unknown'})`,
    });
  }

  mcp.clearLifecycleRefreshWindows(current.serverName);
  if ((command === 'uvx' || command === 'npx') && prevVersion) {
    const pkgSpec = resolveRunnerPackageSpec(command, args);
    if (pkgSpec?.packageName) {
      mcp.queueOneShotPackageSpec(
        current.serverName,
        buildPinnedPackageSpec(command, pkgSpec.packageName, prevVersion),
      );
    }
  }
  await mcp.drainServerRuntimesAsync(current.serverName).catch(() => undefined);
  const restored = await reconnectAndVerify(current.serverName, config).catch(() => ({ ok: false }));
  return finishOperation(id, 'failed', {
    error: verified.message || 'Server failed to connect after package refresh',
    message: restored.ok
      ? 'Refresh failed to verify; reconnected back to the previous package version.'
      : 'Refresh failed; reconnect also needs attention.',
  });
};

const runPoolLifecycle = async (
  id: string,
  config: ServerConfig,
): Promise<ServerLifecycleOperationDto> => {
  const serverName = operations.get(id)!.serverName;
  const current = operations.get(id)!;
  const mcp = await getRuntime();
  const command = config.command || '';
  const args = config.args || [];
  const token = getSharedPoolToken();
  const runners = getPoolRegistry()
    .list()
    .filter((runner) => runner.healthy && !runner.draining);
  const prevVersion = mcp.getServerByName(serverName)?.packageVersion;

  patchOperation(id, {
    phase: 'stopping',
    message: 'Stopping MCP child processes on shared pool runners',
  });
  await mcp.drainServerRuntimesAsync(serverName);

  patchOperation(id, {
    phase: 'cleaning',
    message: `Refreshing package cache across ${runners.length} healthy pool runner(s)`,
  });

  if (command === 'npx') {
    let succeededRunners = 0;
    for (const runner of runners) {
      try {
        if (await agentSupportsLifecycleV2(runner.baseUrl, token)) {
          const res = await clearAgentCache(runner.baseUrl, token, {
            command,
            args,
            serverName,
          });
          if (!res.skippedInUse) succeededRunners += 1;
        } else {
          await legacyClearNpxOnRunner(runner.baseUrl, token, args);
          succeededRunners += 1;
        }
      } catch (error) {
        logger.warn('Failed to clear npx cache on pool runner', {
          runnerId: runner.runnerId,
          error: summarizeErrorForLogging(error),
        });
      }
    }
    if (runners.length > 0 && succeededRunners === 0) {
      throw new Error('Failed to refresh package cache on any healthy pool runner');
    }
  } else if (command === 'uvx') {
    mcp.beginLifecycleUvRefreshWindow(serverName, 120_000);
  }

  if (current.action === 'uninstall') {
    await mcp.toggleServerStatus(serverName, false);
    return finishOperation(id, 'succeeded', {
      message: 'Cleared package cache on shared pool runners and disabled server (config kept)',
    });
  }

  patchOperation(id, { phase: 'verifying', message: 'Reconnecting on shared pool and verifying version' });
  const verified = await reconnectAndVerify(serverName, config);
  if (!verified.ok) {
    await mcp.clearLifecycleRefreshWindows(serverName);
    return finishOperation(id, 'failed', {
      previousVersion: prevVersion,
      error: verified.message || 'Server failed to connect after pool package refresh',
    });
  }
  return finishOperation(id, 'succeeded', {
    previousVersion: prevVersion,
    currentVersion: verified.version,
    message: `Refreshed package on shared pool without restarting pool containers (${prevVersion || '?'} -> ${verified.version || 'unknown'})`,
  });
};

const runLocalLifecycle = async (
  id: string,
  config: ServerConfig,
): Promise<ServerLifecycleOperationDto> => {
  const serverName = operations.get(id)!.serverName;
  const current = operations.get(id)!;
  const mcp = await getRuntime();
  const command = config.command || '';
  const prevVersion = mcp.getServerByName(serverName)?.packageVersion;
  patchOperation(id, { phase: 'cleaning', message: 'Refreshing local package cache' });
  await mcp.drainServerRuntimesAsync(serverName);
  if (current.action === 'uninstall') {
    await clearRunnerCache(command, config.args || []);
    await mcp.toggleServerStatus(serverName, false);
    return finishOperation(id, 'succeeded', { message: 'Local package cache cleared and server disabled' });
  }
  if (command === 'uvx') mcp.queueRunnerReinstall(serverName);
  else await clearRunnerCache(command, config.args || []);
  const verified = await reconnectAndVerify(serverName, config);
  if (!verified.ok) {
    return finishOperation(id, 'failed', { error: verified.message || 'Reconnect failed' });
  }
  return finishOperation(id, 'succeeded', {
    previousVersion: prevVersion,
    currentVersion: verified.version,
    message: 'Refreshed local package cache and reconnected',
  });
};

const runInnerLeaseGuarded = async (
  id: string,
  config: ServerConfig,
  serverName: string,
  body: (baseUrl: string, token: string, agentEnv: Record<string, string>) => Promise<ServerLifecycleOperationDto>,
): Promise<ServerLifecycleOperationDto> => {
  const agentEnv = await buildAgentEnv(config);
  const holdHandle = await ensureSandbox(serverName, config, agentEnv, { acquireLease: true });
  internalContexts.set(id, { token: holdHandle.token, baseUrl: holdHandle.baseUrl });
  try {
    return await body(holdHandle.baseUrl, holdHandle.token, agentEnv);
  } finally {
    await releaseSandbox(holdHandle.containerId).catch(() => undefined);
  }
};

const executeOperationBody = async (id: string): Promise<void> => {
  const initial = operations.get(id);
  if (!initial) return;
  const serverName = initial.serverName;
  const config = await getServerDao().findById(serverName);
  if (!config) throw new Error(`Server not found: ${serverName}`);
  const mcp = await getRuntime();
  const decision = resolveSandboxDecision(config);
  const innerMode = decision.enabled && (decision.profile === 'general' || decision.profile === 'sandbox');
  const poolMode = decision.enabled && decision.profile === 'shared';
  const action = initial.action;

  let result: ServerLifecycleOperationDto | undefined;

  if (action === 'rebuild-sandbox') {
    if (!innerMode) throw new Error('Only inner sandbox containers (general or isolated) can be rebuilt');
    patchOperation(id, { phase: 'stopping', message: 'Rebuilding sandbox container shell (volumes kept)' });
    await mcp.drainServerRuntimesAsync(serverName);
    await removeSandbox(serverName, { purgeHome: false });
    const verified = await reconnectAndVerify(serverName, config);
    result = verified.ok
      ? finishOperation(id, 'succeeded', {
          currentVersion: verified.version,
          message: 'Sandbox container rebuilt on current image; home and data volumes kept',
        })
      : finishOperation(id, 'failed', { error: verified.message });
  } else if (action === 'pause') {
    patchOperation(id, { phase: 'stopping', message: 'Pausing server and stopping child processes' });
    if (innerMode) {
      await runInnerLeaseGuarded(id, config, serverName, async (baseUrl, token) => {
        if (await agentSupportsLifecycleV2(baseUrl, token)) {
          await startAgentLifecycle(baseUrl, token, {
            action: 'pause',
            serverName,
            command: config.command || 'node',
            args: config.args || [],
          }).catch(() => undefined);
        }
        return operations.get(id)!;
      });
    }
    await mcp.drainServerRuntimesAsync(serverName);
    await mcp.toggleServerStatus(serverName, false);
    result = finishOperation(id, 'succeeded', {
      message: 'Server paused; sandbox container and personal data kept',
    });
  } else if (action === 'resume') {
    patchOperation(id, { phase: 'verifying', message: 'Resuming server' });
    if (innerMode) {
      await runInnerLeaseGuarded(id, config, serverName, async (baseUrl, token) => {
        if (await agentSupportsLifecycleV2(baseUrl, token)) {
          await startAgentLifecycle(baseUrl, token, {
            action: 'resume',
            serverName,
            command: config.command || 'node',
            args: config.args || [],
          }).catch((error) => {
            logger.warn('Agent resume call failed', { serverName, error: summarizeErrorForLogging(error) });
          });
        }
        return operations.get(id)!;
      });
    }
    await mcp.toggleServerStatus(serverName, true);
    await mcp.waitForServerConnect(serverName, 45_000);
    const afterInfo = mcp.getServerByName(serverName);
    const lazyOk = hasCredentialTemplate(config) || config.startOnDemand === true;
    let resumedOk = Boolean(afterInfo && (afterInfo.status === 'connected' || lazyOk));
    let failMessage = resumedOk ? '' : afterInfo?.error || 'Server did not connect after resume';
    if (!resumedOk) {
      const verified = await reconnectAndVerify(serverName, config);
      resumedOk = verified.ok;
      if (verified.message) failMessage = verified.message;
    }
    result = resumedOk
      ? finishOperation(id, 'succeeded', {
          ...(afterInfo?.packageVersion ? { currentVersion: afterInfo.packageVersion } : {}),
          message: 'Server resumed and connected',
        })
      : finishOperation(id, 'failed', { error: failMessage, message: `Resume failed: ${failMessage}` });
  } else if (action === 'restart') {
    patchOperation(id, { phase: 'stopping', message: 'Restarting MCP child processes' });
    await mcp.drainServerRuntimesAsync(serverName);
    const verified = await reconnectAndVerify(serverName, config);
    result = verified.ok
      ? finishOperation(id, 'succeeded', {
          currentVersion: verified.version,
          message: 'Server child processes restarted (container kept)',
        })
      : finishOperation(id, 'failed', { error: verified.message });
  } else if (innerMode) {
    result = await runInnerLeaseGuarded(id, config, serverName, (baseUrl, token, agentEnv) =>
      runInnerLifecycle(id, config, baseUrl, token, agentEnv),
    );
  } else if (poolMode) {
    result = await runPoolLifecycle(id, config);
  } else {
    result = await runLocalLifecycle(id, config);
  }

  if (result && operations.get(id)?.status !== result.status) {
    operations.set(id, result);
  }
};

const runWithGuard = async (
  id: string,
  serverName: string,
  releaseGuard: () => void,
): Promise<void> => {
  try {
    const body = async () => {
      try {
        await executeOperationBody(id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn('Server lifecycle operation failed', { serverName, error: summarizeErrorForLogging(error) });
        finishOperation(id, 'failed', { error: message, message });
      }
    };
    if (process.env.ONEHUB_REPLICA_MODE === 'true') {
      await withReplicaLock(`server-lifecycle:${serverName}`, body);
    } else {
      await body();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (operations.get(id)?.status === 'running') {
      finishOperation(id, 'failed', { error: message, message });
      const mcp = await getRuntime();
      mcp.clearLifecycleRefreshWindows(serverName);
      mcp.clearOneShotPackageSpec(serverName);
      const serverConfig = await getServerDao().findById(serverName).catch(() => null);
      if (serverConfig && serverConfig.enabled !== false) {
        await mcp.drainServerRuntimesAsync(serverName).catch(() => undefined);
        await reconnectAndVerify(serverName, serverConfig).catch(() => undefined);
      }
    }
    const mcp = await getRuntime();
    mcp.clearLifecycleRefreshWindows(serverName);
  } finally {
    releaseGuard();
  }
};

export const startServerLifecycle = async (
  serverName: string,
  request: StartServerLifecycleRequest,
): Promise<ServerLifecycleOperationDto> => {
  if (!VALID_ACTIONS.has(request.action)) {
    throw new ServerLifecycleError(`Unsupported lifecycle action: ${String(request.action)}`);
  }
  const targetVersion = request.targetVersion?.trim();
  if (targetVersion && !/^[a-zA-Z0-9._+-]{1,64}$/.test(targetVersion)) {
    throw new ServerLifecycleError('Invalid targetVersion');
  }

  const config = await getServerDao().findById(serverName);
  if (!config) throw new ServerLifecycleError('Server not found', 404);

  const action = request.action;
  if (['install', 'upgrade', 'reinstall'].includes(action)) {
    if (config.enabled === false) {
      throw new ServerLifecycleError(`Cannot ${action} a disabled server: ${serverName}`);
    }
    if (!config.command || !supportsCacheRefresh(config.command)) {
      throw new ServerLifecycleError(
        `Server "${serverName}" does not support cache refresh (command: ${config.command || 'none'}). Only npx and uvx servers are supported.`,
      );
    }
  }

  // Synchronous check-and-set: no await between busy check and guard creation.
  if (isServerLifecycleBusy(serverName)) {
    throw new ServerLifecycleError(`Server "${serverName}" already has a lifecycle operation running`, 409);
  }
  const dto: ServerLifecycleOperationDto = {
    id: crypto.randomUUID(),
    serverName,
    action,
    status: 'running',
    phase: 'queued',
    logs: [],
    startedAt: Date.now(),
    ...(targetVersion ? { targetVersion } : {}),
  };
  const guard = createServerLifecycleGuard(serverName, {
    operationId: dto.id,
    action,
    status: 'running',
    phase: 'queued',
  });

  operations.set(dto.id, dto);
  pruneOperations();
  const task = runOutsideDatabaseTransaction(() =>
    runWithGuard(dto.id, serverName, guard.release),
  ).finally(() => {
    runningTasks.delete(dto.id);
  });
  runningTasks.set(dto.id, task);
  return cloneDto(dto);
};

export const getServerLifecycleOperation = async (
  serverName: string,
  operationId: string,
): Promise<ServerLifecycleOperationDto | undefined> => {
  const local = operations.get(operationId);
  if (!local || local.serverName !== serverName) return undefined;
  if ((local.status === 'running' || local.status === 'queued') && !local.legacyFallback) {
    const sec = internalContexts.get(operationId);
    if (sec?.agentOperationId) {
      const remote = await getAgentLifecycle(sec.baseUrl, sec.token, sec.agentOperationId).catch(
        () => undefined,
      );
      if (remote) {
        local.logs = remote.logs.slice(-40);
        operations.set(operationId, local);
      }
    }
  }
  return cloneDto(local);
};

export const waitForServerLifecycleOperation = async (
  operationId: string,
  timeoutMs = 300_000,
): Promise<ServerLifecycleOperationDto | undefined> => {
  const task = runningTasks.get(operationId);
  if (task) {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
      timer.unref?.();
    });
    try {
      await Promise.race([task, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const dto = operations.get(operationId);
  return dto ? cloneDto(dto) : undefined;
};

export const executeReinstallForServer = async (serverName: string): Promise<void> => {
  const config = await getServerDao().findById(serverName);
  if (!config) throw new Error(`Server configuration not found: ${serverName}`);
  if (config.enabled === false) {
    throw new Error(`Cannot reinstall a disabled server: ${serverName}`);
  }
  if (!config.command || !supportsCacheRefresh(config.command)) {
    throw new Error(
      `Server "${serverName}" does not support cache refresh (command: ${config.command || 'none'}). Only npx and uvx servers are supported.`,
    );
  }
  const started = await startServerLifecycle(serverName, { action: 'reinstall', refreshCache: true });
  const done = await waitForServerLifecycleOperation(started.id, 300_000);
  if (!done || done.status === 'failed') {
    throw new Error(done?.error || `Reinstall did not complete for ${serverName}`);
  }
};

export const rebuildSandboxContainer = async (
  serverName: string,
): Promise<{ success: boolean; message: string }> => {
  const started = await startServerLifecycle(serverName, { action: 'rebuild-sandbox' });
  const done = await waitForServerLifecycleOperation(started.id, 180_000);
  if (!done || done.status !== 'succeeded') {
    return { success: false, message: done?.error || done?.message || 'Sandbox rebuild failed' };
  }
  return { success: true, message: done.message || 'Sandbox rebuilt' };
};

export const resetSandboxLifecycleServiceForTest = (): void => {
  operations.clear();
  runningTasks.clear();
  internalContexts.clear();
};
