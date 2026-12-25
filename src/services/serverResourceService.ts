import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../utils/logger.js';
import { getSandboxService } from './sandbox/sandboxManager.js';
import { resolveSandboxSettings } from './sandbox/sandboxConfig.js';
import { getLocalStdioProcesses } from './mcpService.js';
import { collectSharedPoolProcessMetrics } from './sandbox/sharedPool.js';

export type ResourceRuntime = 'sandbox' | 'local' | 'remote' | 'shared';

export interface ServerResourceInput {
  name: string;
  runtime: ResourceRuntime;
  online: boolean;
}

export interface ServerResourceUsage {
  runtime: ResourceRuntime;
  memUsedMb?: number;
  memLimitMb?: number;
  cpuPct?: number;
  pids?: number;
  startedAt?: string;
  containerName?: string;
}

export interface ServerResourceOverview {
  sandbox: {
    count: number;
    running: number;
    memUsedMb: number;
    memLimitMb: number;
    memPct: number;
    cpuPct: number;
    pids: number;
  };
  local: {
    count: number;
    memUsedMb: number | null;
    memLimitMb: number | null;
    memPct: number | null;
    cpuPct: number | null;
    pids: number | null;
  };
  remote: { count: number; online: number; offline: number };
  storage: { imageGb?: number; volumesMb?: number };
}

export interface ServerResourceSnapshot {
  collectedAt: string;
  overview: ServerResourceOverview;
  servers: Record<string, ServerResourceUsage>;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round2 = (value: number): number => Math.round(value * 100) / 100;

const findHubCgroupDir = (): string | null => {
  try {
    const content = fs.readFileSync('/proc/self/cgroup', 'utf8');
    const line = content
      .split('\n')
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith('0::'));
    const relative = line ? line.slice(3).trim() : '/';
    const candidate = path.join('/sys/fs/cgroup', relative);
    if (fs.existsSync(path.join(candidate, 'memory.current'))) return candidate;
    if (fs.existsSync('/sys/fs/cgroup/memory.current')) return '/sys/fs/cgroup';
  } catch {
    // not Linux or cgroup files unavailable
  }
  return null;
};

let previousHubCpu: { usageUsec: number; at: number } | null = null;

interface HubCgroupStats {
  memUsedMb: number | null;
  memLimitMb: number | null;
  cpuPct: number | null;
  pids: number | null;
}

const readHubCgroupStats = (): HubCgroupStats => {
  const dir = findHubCgroupDir();
  if (!dir) return { memUsedMb: null, memLimitMb: null, cpuPct: null, pids: null };
  try {
    let memUsedBytes: number | null = null;
    const memoryCurrent = Number(fs.readFileSync(path.join(dir, 'memory.current'), 'utf8').trim());
    if (Number.isFinite(memoryCurrent)) {
      let inactiveFile = 0;
      try {
        const stat = fs.readFileSync(path.join(dir, 'memory.stat'), 'utf8');
        const match = /^inactive_file\s+(\d+)$/m.exec(stat);
        if (match) inactiveFile = Number(match[1]);
      } catch {
        // optional
      }
      memUsedBytes = Math.max(0, memoryCurrent - inactiveFile);
    }
    let memLimitBytes: number | null = null;
    try {
      const rawLimit = fs.readFileSync(path.join(dir, 'memory.max'), 'utf8').trim();
      if (rawLimit !== 'max') {
        const parsed = Number(rawLimit);
        if (Number.isFinite(parsed) && parsed > 0) memLimitBytes = parsed;
      }
    } catch {
      // optional
    }
    let pids: number | null = null;
    try {
      const parsedPids = Number(fs.readFileSync(path.join(dir, 'pids.current'), 'utf8').trim());
      if (Number.isFinite(parsedPids)) pids = parsedPids;
    } catch {
      // optional
    }
    let cpuPct: number | null = null;
    try {
      const cpuStat = fs.readFileSync(path.join(dir, 'cpu.stat'), 'utf8');
      const match = /^usage_usec\s+(\d+)$/m.exec(cpuStat);
      if (match) {
        const usageUsec = Number(match[1]);
        const now = Date.now();
        if (previousHubCpu && now > previousHubCpu.at) {
          const deltaUsec = usageUsec - previousHubCpu.usageUsec;
          const deltaSec = (now - previousHubCpu.at) / 1000;
          cpuPct =
            deltaUsec > 0 && deltaSec > 0
              ? Math.round((deltaUsec / 1_000_000 / deltaSec) * 100 * 100) / 100
              : 0;
        } else {
          cpuPct = 0;
        }
        previousHubCpu = { usageUsec, at: now };
      }
    } catch {
      // optional
    }
    return {
      memUsedMb: memUsedBytes === null ? null : round1(memUsedBytes / 1024 / 1024),
      memLimitMb: memLimitBytes === null ? null : round1(memLimitBytes / 1024 / 1024),
      cpuPct,
      pids,
    };
  } catch (error) {
    logger.debug?.('Failed to read hub cgroup stats', { error });
    return { memUsedMb: null, memLimitMb: null, cpuPct: null, pids: null };
  }
};

interface ProcEntry {
  pid: number;
  ppid: number;
  ticks: number;
  starttime: number;
}

interface LocalProcessStat {
  memUsedMb: number;
  cpuPct: number;
  pids: number;
  startedAt?: string;
}

const previousLocalTicks = new Map<string, { ticks: number; at: number }>();

const readBootTimeSeconds = (): number | null => {
  try {
    const stat = fs.readFileSync('/proc/stat', 'utf8');
    const match = /^btime\s+(\d+)$/m.exec(stat);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
};

const scanProcTable = (): Map<number, ProcEntry> => {
  const entries = new Map<number, ProcEntry>();
  let names: string[];
  try {
    names = fs.readdirSync('/proc');
  } catch {
    return entries;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const close = stat.lastIndexOf(')');
      if (close < 0) continue;
      const fields = stat
        .slice(close + 2)
        .trim()
        .split(' ');
      const ppid = Number(fields[1]);
      const utime = Number(fields[11]);
      const stime = Number(fields[12]);
      const starttime = Number(fields[19]);
      if (!Number.isFinite(ppid)) continue;
      entries.set(pid, {
        pid,
        ppid,
        ticks: (Number.isFinite(utime) ? utime : 0) + (Number.isFinite(stime) ? stime : 0),
        starttime: Number.isFinite(starttime) ? starttime : 0,
      });
    } catch {
      // process exited while scanning
    }
  }
  return entries;
};

const readPidRssKb = (pid: number): number => {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
    return match ? Number(match[1]) : 0;
  } catch {
    return 0;
  }
};

const collectLocalProcessStats = (
  processes: Array<{ name: string; pid: number }>,
): Map<string, LocalProcessStat> => {
  const result = new Map<string, LocalProcessStat>();
  if (processes.length === 0) return result;
  const table = scanProcTable();
  if (table.size === 0) return result;
  const childrenByParent = new Map<number, number[]>();
  for (const entry of table.values()) {
    const list = childrenByParent.get(entry.ppid) ?? [];
    list.push(entry.pid);
    childrenByParent.set(entry.ppid, list);
  }
  const bootTime = readBootTimeSeconds();
  const now = Date.now();

  for (const { name, pid } of processes) {
    const seen = new Set<number>();
    const stack = [pid];
    let rssKb = 0;
    let ticks = 0;
    let firstEntry: ProcEntry | undefined;
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      const entry = table.get(current);
      if (entry) {
        rssKb += readPidRssKb(current);
        ticks += entry.ticks;
        if (!firstEntry && current === pid) firstEntry = entry;
      }
      for (const child of childrenByParent.get(current) ?? []) stack.push(child);
    }
    if (seen.size === 0) continue;
    const previous = previousLocalTicks.get(name);
    let cpuPct = 0;
    if (previous && now > previous.at) {
      const deltaTicks = ticks - previous.ticks;
      const deltaSec = (now - previous.at) / 1000;
      if (deltaTicks > 0 && deltaSec > 0) {
        // USER_HZ is 100 on Linux x86_64.
        cpuPct = round2((deltaTicks / 100 / deltaSec) * 100);
      }
    }
    previousLocalTicks.set(name, { ticks, at: now });
    const startedAt =
      bootTime && firstEntry?.starttime
        ? new Date((bootTime + firstEntry.starttime / 100) * 1000).toISOString()
        : undefined;
    result.set(name, {
      memUsedMb: round1(rssKb / 1024),
      cpuPct,
      pids: seen.size,
      ...(startedAt ? { startedAt } : {}),
    });
  }
  return result;
};

const CACHE_TTL_MS = 5_000;
let cachedSnapshot: { at: number; snapshot: ServerResourceSnapshot } | null = null;
let inFlightCollection: Promise<ServerResourceSnapshot> | null = null;

const buildSnapshot = async (
  servers: ServerResourceInput[],
): Promise<ServerResourceSnapshot> => {
  const settings = resolveSandboxSettings();
  const hasSandboxServers = servers.some((server) => server.runtime === 'sandbox');
  let sandboxStats: Awaited<ReturnType<ReturnType<typeof getSandboxService>['getResourceStats']>> = {
    containers: [],
  };
  if (settings.enabled || hasSandboxServers) {
    try {
      sandboxStats = await getSandboxService().getResourceStats();
    } catch (error) {
      logger.warn('Failed to collect sandbox resource stats', { error });
    }
  }
  const sandboxByServer = new Map(
    sandboxStats.containers.map((container) => [container.serverName, container]),
  );

  let localProcesses: Array<{ name: string; pid: number }> = [];
  try {
    localProcesses = getLocalStdioProcesses();
  } catch {
    // Not running on Linux or process info unavailable.
  }
  const localByServer = collectLocalProcessStats(localProcesses);
  const hubStats = readHubCgroupStats();

  const sharedMetrics: Awaited<ReturnType<typeof collectSharedPoolProcessMetrics>> =
    servers.some((server) => server.runtime === 'shared')
      ? await collectSharedPoolProcessMetrics().catch(() => ({}))
      : {};

  const serverResources: Record<string, ServerResourceUsage> = {};
  for (const server of servers) {
    if (server.runtime === 'sandbox') {
      const stat = sandboxByServer.get(server.name);
      serverResources[server.name] = {
        runtime: 'sandbox',
        ...(stat
          ? {
              memUsedMb: stat.memUsedMb,
              memLimitMb: stat.memLimitMb,
              cpuPct: stat.cpuPct,
              pids: stat.pids,
              ...(stat.startedAt ? { startedAt: stat.startedAt } : {}),
              containerName: stat.containerName,
            }
          : {}),
      };
    } else if (server.runtime === 'shared') {
      const metrics = sharedMetrics[server.name];
      serverResources[server.name] = {
        runtime: 'shared',
        ...(metrics
          ? {
              memUsedMb: metrics.memUsedMb,
              ...(metrics.cpuPct !== undefined ? { cpuPct: metrics.cpuPct } : {}),
              ...(metrics.pids !== undefined ? { pids: metrics.pids } : {}),
            }
          : {}),
      };
    } else if (server.runtime === 'local') {
      const stat = localByServer.get(server.name);
      serverResources[server.name] = {
        runtime: 'local',
        ...(stat
          ? {
              memUsedMb: stat.memUsedMb,
              cpuPct: stat.cpuPct,
              pids: stat.pids,
              ...(stat.startedAt ? { startedAt: stat.startedAt } : {}),
            }
          : {}),
      };
    } else {
      serverResources[server.name] = { runtime: 'remote' };
    }
  }

  const sandboxServers = servers.filter((server) => server.runtime === 'sandbox');
  const localServers = servers.filter((server) => server.runtime === 'local');
  const remoteServers = servers.filter((server) => server.runtime === 'remote');

  const sandboxMemUsedMb = round1(
    sandboxStats.containers.reduce((sum, container) => sum + container.memUsedMb, 0),
  );
  const sumContainerLimits = sandboxStats.containers.reduce(
    (sum, container) => sum + container.memLimitMb,
    0,
  );
  const sandboxMemLimitMb =
    settings.maxMemoryMb > 0 ? settings.maxMemoryMb : round1(sumContainerLimits);
  const sandboxCpuPct = round2(
    sandboxStats.containers.reduce((sum, container) => sum + container.cpuPct, 0),
  );
  const sandboxPids = sandboxStats.containers.reduce((sum, container) => sum + container.pids, 0);
  const sandboxRunning = sandboxStats.containers.filter(
    (container) => container.state === 'running',
  ).length;

  return {
    collectedAt: new Date().toISOString(),
    overview: {
      sandbox: {
        count: sandboxServers.length,
        running: sandboxRunning,
        memUsedMb: sandboxMemUsedMb,
        memLimitMb: sandboxMemLimitMb,
        memPct: sandboxMemLimitMb > 0 ? round1((sandboxMemUsedMb / sandboxMemLimitMb) * 100) : 0,
        cpuPct: sandboxCpuPct,
        pids: sandboxPids,
      },
      local: {
        count: localServers.length,
        memUsedMb: hubStats.memUsedMb,
        memLimitMb: hubStats.memLimitMb,
        memPct:
          hubStats.memUsedMb !== null && hubStats.memLimitMb && hubStats.memLimitMb > 0
            ? round1((hubStats.memUsedMb / hubStats.memLimitMb) * 100)
            : null,
        cpuPct: hubStats.cpuPct,
        pids: hubStats.pids,
      },
      remote: {
        count: remoteServers.length,
        online: remoteServers.filter((server) => server.online).length,
        offline: remoteServers.filter((server) => !server.online).length,
      },
      storage: {
        ...(sandboxStats.storage?.imageGb !== undefined
          ? { imageGb: sandboxStats.storage.imageGb }
          : {}),
        ...(sandboxStats.storage?.volumesMb !== undefined
          ? { volumesMb: sandboxStats.storage.volumesMb }
          : {}),
      },
    },
    servers: serverResources,
  };
};

export const collectServerResources = async (
  servers: ServerResourceInput[],
  options: { force?: boolean } = {},
): Promise<ServerResourceSnapshot> => {
  const now = Date.now();
  if (!options.force && cachedSnapshot && now - cachedSnapshot.at < CACHE_TTL_MS) {
    return cachedSnapshot.snapshot;
  }
  if (inFlightCollection) return inFlightCollection;
  inFlightCollection = buildSnapshot(servers)
    .then((snapshot) => {
      cachedSnapshot = { at: Date.now(), snapshot };
      return snapshot;
    })
    .finally(() => {
      inFlightCollection = null;
    });
  return inFlightCollection;
};

export const resetServerResourceStateForTests = (): void => {
  cachedSnapshot = null;
  inFlightCollection = null;
  previousHubCpu = null;
  previousLocalTicks.clear();
};
