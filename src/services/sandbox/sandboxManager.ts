import net from 'node:net';
import { logger } from '../../utils/logger.js';
import { withServerLogContext } from '../../utils/serverLogContext.js';
import type { SandboxProfile, ServerConfig } from '../../types/index.js';
import {
  buildSandboxSpec,
  mergeLiveSandboxSettings,
  resolveSandboxDecision,
  resolveSandboxSettings,
  sandboxDataVolumeName,
  sandboxHomeVolumeName,
  SANDBOX_CONTAINER_PORT,
  SANDBOX_LABEL_KIND,
  SANDBOX_LABEL_MANAGED,
  SANDBOX_LABEL_SERVER,
  type SandboxSettings,
} from './sandboxConfig.js';
import {
  DockerApiError,
  DockerEngineClient,
  type DockerContainerInspect,
  type DockerContainerSummary,
} from './dockerClient.js';

export interface SandboxHandle {
  url: string;
  baseUrl: string;
  token: string;
  containerId: string;
  containerName: string;
  profile: SandboxProfile;
  useAgent: boolean;
}

export interface SandboxResourceStat {
  serverName: string;
  containerName: string;
  containerId: string;
  state?: string;
  memUsedMb: number;
  memLimitMb: number;
  cpuPct: number;
  pids: number;
  startedAt?: string;
}

export interface SandboxResourceSnapshot {
  containers: SandboxResourceStat[];
  storage?: { imageGb?: number; volumesMb?: number };
}

const MANAGED_LABEL_FILTERS = [`${SANDBOX_LABEL_MANAGED}=1`];

const extractAssignedPort = (inspected: DockerContainerInspect | null): number | undefined => {
  const ports = inspected?.NetworkSettings?.Ports?.[`${SANDBOX_CONTAINER_PORT}/tcp`];
  if (!Array.isArray(ports)) return undefined;
  const entry = ports.find((candidate) => candidate?.HostPort);
  const port = entry?.HostPort ? Number(entry.HostPort) : NaN;
  return Number.isInteger(port) && port > 0 ? port : undefined;
};

const waitForTcp = (host: string, port: number, timeoutMs: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    let lastError: Error | undefined;
    const attempt = () => {
      const socket = net.connect({ host, port });
      let settled = false;
      const cleanup = () => {
        socket.removeAllListeners();
        socket.destroy();
      };
      socket.setTimeout(2000);
      socket.once('connect', () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      });
      const retry = (error?: Error) => {
        if (settled) return;
        settled = true;
        lastError = error;
        cleanup();
        if (Date.now() >= deadline) {
          reject(
            new Error(
              `Sandbox endpoint ${host}:${port} did not become reachable within ${timeoutMs}ms${
                lastError ? `: ${lastError.message}` : ''
              }`,
            ),
          );
        } else {
          const timer = setTimeout(attempt, 150);
          timer.unref?.();
        }
      };
      socket.once('error', retry);
      socket.once('timeout', () => retry(new Error('connect timeout')));
    };
    attempt();
  });

export class SandboxService {
  private client: DockerEngineClient;
  private settings: SandboxSettings;
  private waitForReady: (host: string, port: number, timeoutMs: number) => Promise<void>;
  private locks = new Map<string, Promise<unknown>>();
  private dindStartChain: Promise<void> = Promise.resolve();
  private logFollowers = new Map<string, () => void>();
  private leases = new Map<string, { serverName: string; count: number; profile: SandboxProfile }>();

  constructor(
    client: DockerEngineClient,
    settings: SandboxSettings,
    waitForReady: (host: string, port: number, timeoutMs: number) => Promise<void> = waitForTcp,
  ) {
    this.client = client;
    this.settings = settings;
    this.waitForReady = waitForReady;
  }

  private withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(name) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    const tracked = settled.finally(() => {
      if (this.locks.get(name) === tracked) this.locks.delete(name);
    });
    this.locks.set(name, tracked);
    return run;
  }

  // DinD runs a single daemon on shared storage; bringing several sandbox
  // containers up at once makes every container slow to become ready. Queue
  // only the create/start/wait path so containers come up one at a time while
  // other runtimes (shared pool, local, remote HTTP) keep connecting in parallel.
  private withDindStartLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.dindStartChain.then(fn, fn);
    this.dindStartChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async findContainersForServer(name: string): Promise<DockerContainerSummary[]> {
    const containers = await this.client.listContainers(MANAGED_LABEL_FILTERS);
    return containers.filter(
      (container) =>
        container.Labels?.[SANDBOX_LABEL_MANAGED] === '1' &&
        container.Labels?.[SANDBOX_LABEL_SERVER] === name &&
        (container.Labels?.[SANDBOX_LABEL_KIND] ?? 'container') === 'container',
    );
  }

  private async removeNetworksForServer(name: string): Promise<void> {
    const networks = await this.client
      .listNetworks(MANAGED_LABEL_FILTERS)
      .catch(() => []);
    for (const network of networks) {
      if (
        network.Labels?.[SANDBOX_LABEL_MANAGED] === '1' &&
        network.Labels?.[SANDBOX_LABEL_SERVER] === name &&
        network.Labels?.[SANDBOX_LABEL_KIND] === 'network'
      ) {
        await this.client.removeNetwork(network.Id).catch((error) => {
          logger.warn('Failed to remove sandbox network', { serverName: name, error });
        });
      }
    }
  }

  private stopLogFollower(containerId: string): void {
    const stop = this.logFollowers.get(containerId);
    if (stop) {
      this.logFollowers.delete(containerId);
      try {
        stop();
      } catch {
        // ignore
      }
    }
  }

  private acquireLease(containerId: string, serverName: string, profile: SandboxProfile): void {
    const existing = this.leases.get(containerId);
    if (existing) existing.count += 1;
    else this.leases.set(containerId, { serverName, count: 1, profile });
  }

  private clearLeasesForServer(serverName: string): void {
    for (const [containerId, lease] of this.leases.entries()) {
      if (lease.serverName === serverName) this.leases.delete(containerId);
    }
  }

  async release(containerId: string): Promise<void> {
    const lease = this.leases.get(containerId);
    if (!lease) return;
    if (lease.count > 1) {
      lease.count -= 1;
      return;
    }
    this.leases.delete(containerId);
    // General sandboxes stay warm across reconnects and MCP package refreshes;
    // their lifecycle is governed by configHash and explicit removal/reconcile.
    if (lease.profile === 'general') {
      return;
    }
    await this.withLock(lease.serverName, async () => {
      const containers = await this.findContainersForServer(lease.serverName).catch(() => []);
      const target = containers.find((candidate) => candidate.Id === containerId);
      if (target) {
        await this.stopAndRemoveContainer(target.Id);
      }
      if (containers.every((candidate) => candidate.Id === containerId)) {
        await this.removeNetworksForServer(lease.serverName);
      }
    });
  }

  private attachLogFollower(serverName: string, containerId: string): void {
    if (this.logFollowers.has(containerId)) return;
    const follower = this.client.followContainerLogs(containerId, (line) => {
      withServerLogContext(serverName, () =>
        logger.log('Upstream server stderr', JSON.stringify({ serverName, message: line })),
      );
    });
    this.logFollowers.set(containerId, follower.stop);
  }

  private async stopAndRemoveContainer(containerId: string): Promise<void> {
    this.stopLogFollower(containerId);
    // Sandboxes are stateless: a forced remove stops a running MCP proxy in one
    // call and also clears containers stranded in the Created state.
    await this.client.removeContainer(containerId, true).catch((error) => {
      logger.warn('Failed to remove sandbox container', { containerId, error });
    });
  }

  private async ensureImage(image: string): Promise<void> {
    if (await this.client.inspectImage(image)) return;
    logger.log(`Pulling sandbox image ${image} ...`);
    await this.client.pullImage(image);
    if (!(await this.client.inspectImage(image))) {
      throw new Error(`Sandbox image ${image} is still missing after pull`);
    }
    logger.log(`Sandbox image ready: ${image}`);
  }

  private async ensureHomeVolume(volumeName: string, labels: Record<string, string>): Promise<void> {
    if (await this.client.inspectVolume(volumeName)) return;
    await this.client.createVolume(volumeName, labels);
  }

  private async ensureDataVolume(
    spec: ReturnType<typeof buildSandboxSpec>,
  ): Promise<void> {
    if (!spec.useAgent) return;
    if (await this.client.inspectVolume(spec.dataVolumeName)) return;
    await this.client.createVolume(spec.dataVolumeName, spec.dataVolumeLabels);
  }

  private async ensureNetwork(
    networkName: string,
    labels: Record<string, string>,
  ): Promise<void> {
    const networks = await this.client.listNetworks(MANAGED_LABEL_FILTERS);
    const existing = networks.find(
      (network) => network.Name === networkName && network.Labels?.[SANDBOX_LABEL_MANAGED] === '1',
    );
    if (existing) return;
    await this.client.createNetwork(networkName, labels);
  }

  private async cleanupAfterFailedStart(
    serverName: string,
    containerId: string | undefined,
    containerName: string,
    networkName: string,
    reason: unknown,
  ): Promise<Error> {
    let logsTail = '';
    if (containerId) {
      logsTail = await this.client.containerLogsTail(containerId, 40).catch(() => '');
      await this.stopAndRemoveContainer(containerId);
    } else {
      // A create request that timed out may still finish inside the daemon and
      // leave a Created container behind; poll briefly before giving up.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const existing = (
          await this.client.listContainers(MANAGED_LABEL_FILTERS).catch(() => [])
        ).find((container) =>
          container.Names?.some((candidate) => candidate === `/${containerName}`),
        );
        if (existing) {
          await this.stopAndRemoveContainer(existing.Id);
          break;
        }
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 300);
          timer.unref?.();
        });
      }
    }
    await this.removeNetworksForServer(serverName).catch(() => undefined);
    const message = reason instanceof Error ? reason.message : String(reason);
    return new Error(
      `Sandbox container for "${serverName}" failed: ${message}${
        logsTail ? ` | container log: ${logsTail.trim().slice(-600)}` : ''
      }`,
      { cause: reason },
    );
  }

  async ensure(
    name: string,
    config: ServerConfig,
    env: Record<string, string> = {},
    options?: { acquireLease?: boolean },
  ): Promise<SandboxHandle> {
    const shouldLease = options?.acquireLease !== false;
    const liveSettings = mergeLiveSandboxSettings(this.settings);
    const decision = resolveSandboxDecision(config, liveSettings);
    if (!decision.enabled) {
      throw new Error(`Server "${name}" is not eligible for sandbox execution: ${decision.reason}`);
    }
    const spec = buildSandboxSpec(name, config, liveSettings, env);

    return this.withLock(name, async () => {
      const existing = await this.findContainersForServer(name);
      for (const container of existing) {
        if (
          container.State === 'running' &&
          container.Labels?.['onehub.config-hash'] === spec.configHash
        ) {
          const inspected = await this.client.inspectContainer(container.Id);
          const port = extractAssignedPort(inspected);
          if (port) {
            if (!spec.useAgent) this.attachLogFollower(name, container.Id);
            if (shouldLease) this.acquireLease(container.Id, name, spec.profile);
            const baseUrl = `http://${this.settings.host}:${port}`;
            return {
              url: spec.useAgent ? baseUrl : `${baseUrl}/mcp`,
              baseUrl,
              token: spec.authToken,
              containerId: container.Id,
              containerName: spec.containerName,
              profile: spec.profile,
              useAgent: spec.useAgent,
            };
          }
        }
      }

      return this.withDindStartLock(async () => {
        for (const container of existing) {
          await this.stopAndRemoveContainer(container.Id);
        }
        await this.removeNetworksForServer(name);

        await this.ensureImage(spec.image);
        await this.ensureHomeVolume(spec.volumeName, spec.volumeLabels);
        await this.ensureDataVolume(spec);
        await this.ensureNetwork(spec.networkName, spec.networkLabels);

        let containerId: string | undefined;
        try {
          // Clear any stale container with this exact name (even one left in the
          // Created state by an interrupted previous attempt).
          await this.client.removeContainer(spec.containerName, true).catch(() => undefined);
          try {
            containerId = (
              await this.client.createContainer(spec.containerName, spec.createConfig)
            ).Id;
          } catch (error) {
            if (error instanceof DockerApiError && error.statusCode === 409) {
              const conflict = (
                await this.client.listContainers(MANAGED_LABEL_FILTERS)
              ).find((container) =>
                container.Names?.some((candidate) => candidate === `/${spec.containerName}`),
              );
              if (conflict) await this.stopAndRemoveContainer(conflict.Id);
              containerId = (
                await this.client.createContainer(spec.containerName, spec.createConfig)
              ).Id;
            } else {
              throw error;
            }
          }
          await this.client.startContainer(containerId);
          const inspected = await this.client.inspectContainer(containerId);
          const port = extractAssignedPort(inspected);
          if (!port) throw new Error('Sandbox container did not expose an MCP port');
          await this.waitForReady(this.settings.host, port, liveSettings.startTimeoutMs);
          logger.log(
            `Sandbox container ready for ${name}: ${spec.containerName} on ${this.settings.host}:${port}`,
          );
          if (shouldLease) this.acquireLease(containerId, name, spec.profile);
          const baseUrl = `http://${this.settings.host}:${port}`;
          if (!spec.useAgent) this.attachLogFollower(name, containerId);
          return {
            url: spec.useAgent ? baseUrl : `${baseUrl}/mcp`,
            baseUrl,
            token: spec.authToken,
            containerId,
            containerName: spec.containerName,
            profile: spec.profile,
            useAgent: spec.useAgent,
          };
        } catch (error) {
          throw await this.cleanupAfterFailedStart(
            name,
            containerId,
            spec.containerName,
            spec.networkName,
            error,
          );
        }
      });
    });
  }

  async getResourceStats(): Promise<SandboxResourceSnapshot> {
    const summary = await this.client
      .listContainers(MANAGED_LABEL_FILTERS)
      .catch(() => []);
    const managed = summary.filter(
      (container) =>
        container.Labels?.[SANDBOX_LABEL_MANAGED] === '1' &&
        (container.Labels?.[SANDBOX_LABEL_KIND] ?? 'container') === 'container',
    );
    const results: Array<SandboxResourceStat | null> = await Promise.all(
      managed.map(async (container): Promise<SandboxResourceStat | null> => {
        const serverName = container.Labels?.[SANDBOX_LABEL_SERVER];
        if (!serverName) return null;
        const [inspected, stats] = await Promise.all([
          this.client.inspectContainer(container.Id).catch(() => null),
          this.client.containerStats(container.Id).catch(() => null),
        ]);
        if (!stats) return null;
        const containerName = (inspected?.Name ?? container.Names?.[0] ?? '').replace(/^\//, '');
        return {
          serverName,
          containerName,
          containerId: container.Id,
          state: inspected?.State?.Status ?? container.State,
          memUsedMb: Math.round((stats.memUsedBytes / 1024 / 1024) * 10) / 10,
          memLimitMb: Math.round((stats.memLimitBytes / 1024 / 1024) * 10) / 10,
          cpuPct: stats.cpuPct,
          pids: stats.pids,
          ...(inspected?.State?.StartedAt ? { startedAt: inspected.State.StartedAt } : {}),
        } satisfies SandboxResourceStat;
      }),
    );
    const containers = results.filter((item): item is SandboxResourceStat => item !== null);
    let storage: SandboxResourceSnapshot['storage'];
    try {
      const df = await this.client.systemDfSummary();
      if (df) {
        storage = {
          imageGb: Math.round((df.imagesSizeBytes / 1024 ** 3) * 100) / 100,
          volumesMb: Math.round((df.volumesSizeBytes / 1024 / 1024) * 10) / 10,
        };
      }
    } catch {
      // Storage summary is optional.
    }
    return { containers, ...(storage ? { storage } : {}) };
  }

  async remove(name: string, options?: { purgeHome?: boolean }): Promise<void> {
    return this.withLock(name, async () => {
      try {
        const containers = await this.findContainersForServer(name);
        for (const container of containers) {
          await this.stopAndRemoveContainer(container.Id);
        }
        await this.removeNetworksForServer(name);
        this.clearLeasesForServer(name);
        if (options?.purgeHome) {
          await this.client.removeVolume(sandboxHomeVolumeName(name)).catch((error) => {
            logger.warn('Failed to remove sandbox home volume', { serverName: name, error });
          });
          await this.client.removeVolume(sandboxDataVolumeName(name)).catch(() => undefined);
        }
      } catch (error) {
        logger.warn('Failed to remove sandbox for server', { serverName: name, error });
      }
    });
  }

  async reconcileOrphans(expected: SandboxReconcileTarget[]): Promise<number> {
    const expectedByServer = new Map(expected.map((entry) => [entry.serverName, entry]));
    const containers = await this.client.listContainers(MANAGED_LABEL_FILTERS).catch(() => []);
    let removed = 0;
    for (const container of containers) {
      if (container.Labels?.[SANDBOX_LABEL_MANAGED] !== '1') continue;
      const kind = container.Labels?.[SANDBOX_LABEL_KIND] ?? 'container';
      if (kind !== 'container') continue;
      const serverName = container.Labels?.[SANDBOX_LABEL_SERVER] || '';
      const target = serverName ? expectedByServer.get(serverName) : undefined;
      const profileMismatch = target
        ? container.Labels?.['onehub.profile'] !== target.profile
        : false;
      const hashMismatch =
        target?.useAgent !== false &&
        target !== undefined &&
        container.Labels?.['onehub.config-hash'] !== target.configHash;
      const notRunning = container.State !== 'running';
      if (!target || profileMismatch || hashMismatch || notRunning) {
        await this.stopAndRemoveContainer(container.Id);
        this.leases.delete(container.Id);
        removed += 1;
      }
    }
    return removed;
  }

  async cleanupAll(): Promise<number> {
    let removed = 0;
    const containers = await this.client.listContainers(MANAGED_LABEL_FILTERS).catch(() => []);
    for (const container of containers) {
      if (container.Labels?.[SANDBOX_LABEL_MANAGED] !== '1') continue;
      await this.stopAndRemoveContainer(container.Id);
      removed++;
    }
    const networks = await this.client.listNetworks(MANAGED_LABEL_FILTERS).catch(() => []);
    for (const network of networks) {
      if (
        network.Labels?.[SANDBOX_LABEL_MANAGED] === '1' &&
        network.Labels?.[SANDBOX_LABEL_KIND] === 'network'
      ) {
        await this.client.removeNetwork(network.Id).catch((error) => {
          logger.warn('Failed to remove orphan sandbox network', { network: network.Name, error });
        });
      }
    }
    this.leases.clear();
    return removed;
  }
}

export interface SandboxReconcileTarget {
  serverName: string;
  profile: SandboxProfile;
  configHash: string;
  useAgent: boolean;
}

let defaultService: { key: string; service: SandboxService } | null = null;

export const getSandboxService = (): SandboxService => {
  const settings = resolveSandboxSettings();
  const key = JSON.stringify([
    settings.dockerHost,
    settings.host,
    settings.image,
    settings.defaultMemoryMb,
    settings.defaultCpus,
    settings.pidsLimit,
    settings.startTimeoutMs,
    settings.maxMemoryMb,
  ]);
  if (!defaultService || defaultService.key !== key) {
    defaultService = {
      key,
      service: new SandboxService(new DockerEngineClient(settings.dockerHost), settings),
    };
  }
  return defaultService.service;
};

export const ensureSandbox = (
  name: string,
  config: ServerConfig,
  env: Record<string, string> = {},
  options?: { acquireLease?: boolean },
): Promise<SandboxHandle> => getSandboxService().ensure(name, config, env, options);

export const releaseSandbox = (containerId: string): Promise<void> =>
  getSandboxService().release(containerId);

export const removeSandbox = (name: string, options?: { purgeHome?: boolean }): Promise<void> =>
  getSandboxService().remove(name, options);

export const cleanupOrphanSandboxes = (
  expected: SandboxReconcileTarget[],
): Promise<number> => getSandboxService().reconcileOrphans(expected);
