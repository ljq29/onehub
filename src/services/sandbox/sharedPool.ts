import crypto from 'node:crypto';
import http from 'node:http';
import type { Request, Response } from 'express';
import {
  AgentStdioTransport,
  AgentProcessStartError,
  type AgentStdioTransportOptions,
} from './agentStdioTransport.js';
import {
  getSharedPoolToken,
  isGeneralSandboxConfigured,
  registerPoolAvailabilityProvider,
} from './sandboxConfig.js';
import { logger } from '../../utils/logger.js';

export const POOL_HEARTBEAT_TTL_MS = 45_000;
const POOL_STALE_KEEP_MS = 10 * 60_000;
const MAX_PLACEMENT_ATTEMPTS = 3;

export interface PoolRunnerRecord {
  runnerId: string;
  baseUrl: string;
  healthy: boolean;
  draining: boolean;
  activeProcesses: number;
  activePersonalProcesses: number;
  capacityTotal: number;
  listenPort: number;
  agentVersion?: string;
  lastSeen: number;
  offlineSince?: number;
}

const safeTokenEqual = (a: string, b: string): boolean => {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};

export const normalizeRemoteAddress = (addr: string | undefined): string => {
  let s = String(addr || '').trim();
  if (s.startsWith('::ffff:')) s = s.slice(7);
  return s;
};

const nonNegInt = (v: unknown, fallback: number): number => {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
};

export class PoolRegistry {
  private runners = new Map<string, PoolRunnerRecord>();
  private sticky = new Map<string, string>();

  prune(now = Date.now()): void {
    for (const [id, rec] of this.runners.entries()) {
      if (now - rec.lastSeen > POOL_HEARTBEAT_TTL_MS) {
        if (!rec.offlineSince) rec.offlineSince = now;
        rec.healthy = false;
      }
      if (rec.offlineSince && now - rec.offlineSince > POOL_STALE_KEEP_MS) {
        this.runners.delete(id);
        for (const [key, rid] of this.sticky.entries()) {
          if (rid === id) this.sticky.delete(key);
        }
      }
    }
  }

  register(input: Omit<PoolRunnerRecord, 'lastSeen' | 'offlineSince'>): PoolRunnerRecord {
    const now = Date.now();
    const existing = this.runners.get(input.runnerId);
    const rec: PoolRunnerRecord = {
      ...input,
      lastSeen: now,
      offlineSince: input.healthy ? undefined : (existing?.offlineSince ?? (input.draining ? undefined : now)),
    };
    if (input.healthy) rec.offlineSince = undefined;
    this.runners.set(input.runnerId, rec);
    return rec;
  }

  isAvailable(): boolean {
    this.prune();
    for (const rec of this.runners.values()) {
      if (rec.healthy && !rec.draining) return true;
    }
    return false;
  }

  list(): PoolRunnerRecord[] {
    this.prune();
    return [...this.runners.values()].sort((a, b) => {
      const aOn = a.healthy && !a.draining ? 1 : 0;
      const bOn = b.healthy && !b.draining ? 1 : 0;
      if (aOn !== bOn) return bOn - aOn;
      return b.lastSeen - a.lastSeen;
    });
  }

  candidates(stickyKey: string | undefined, exclude: Set<string>): PoolRunnerRecord[] {
    this.prune();
    const eligible = [...this.runners.values()].filter(
      (rec) =>
        rec.healthy &&
        !rec.draining &&
        !exclude.has(rec.runnerId) &&
        rec.activeProcesses < rec.capacityTotal,
    );
    eligible.sort((a, b) => {
      const stickyId = stickyKey ? this.sticky.get(stickyKey) : undefined;
      const aSticky = stickyId && a.runnerId === stickyId ? 1 : 0;
      const bSticky = stickyId && b.runnerId === stickyId ? 1 : 0;
      if (aSticky !== bSticky) return bSticky - aSticky;
      const la = a.activeProcesses / Math.max(1, a.capacityTotal);
      const lb = b.activeProcesses / Math.max(1, b.capacityTotal);
      if (Math.abs(la - lb) > 0.001) return la - lb;
      return Math.random() - 0.5;
    });
    return eligible;
  }

  setSticky(key: string, runnerId: string): void {
    this.sticky.set(key, runnerId);
  }

  clearStickyForRunner(runnerId: string): void {
    for (const [key, rid] of this.sticky.entries()) {
      if (rid === runnerId) this.sticky.delete(key);
    }
  }

  clear(): void {
    this.runners.clear();
    this.sticky.clear();
  }
}

let registrySingleton: PoolRegistry | null = null;
export const getPoolRegistry = (): PoolRegistry => {
  if (!registrySingleton) registrySingleton = new PoolRegistry();
  return registrySingleton;
};

(
  registerPoolAvailabilityProvider as ((fn: () => boolean) => void) | undefined
)?.(() => {
  const token = getSharedPoolToken();
  if (!token) return false;
  return getPoolRegistry().isAvailable();
});

export const poolHeartbeatHandler = (req: Request, res: Response): void => {
  if (!isGeneralSandboxConfigured()) {
    res.status(404).json({ success: false, message: 'Shared pool is not enabled' });
    return;
  }
  const expected = getSharedPoolToken();
  const auth = String(req.headers.authorization || '');
  const presented = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!expected || !safeTokenEqual(presented, expected)) {
    res.status(401).json({ success: false, message: 'Invalid pool token' });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const runnerId = typeof body.runnerId === 'string' ? body.runnerId.trim().slice(0, 128) : '';
  const listenPort = typeof body.listenPort === 'number' ? body.listenPort : NaN;
  if (!runnerId || !Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
    res.status(400).json({ success: false, message: 'runnerId and valid listenPort are required' });
    return;
  }

  let ip = normalizeRemoteAddress(req.socket?.remoteAddress);
  if (!ip && req.ip) ip = normalizeRemoteAddress(req.ip);
  if (!ip || /[\s/]/.test(ip)) {
    res.status(400).json({ success: false, message: 'Could not determine runner IP' });
    return;
  }
  const hostPart = ip.includes(':') ? `[${ip}]` : ip;
  const baseUrl = `http://${hostPart}:${listenPort}`;

  const rec = getPoolRegistry().register({
    runnerId,
    baseUrl,
    healthy: body.healthy !== false,
    draining: body.draining === true,
    activeProcesses: nonNegInt(body.activeProcesses, 0),
    activePersonalProcesses: nonNegInt(body.activePersonalProcesses, 0),
    capacityTotal: Math.max(1, nonNegInt(body.capacityTotal, 20)),
    listenPort,
    agentVersion: typeof body.agentVersion === 'string' ? body.agentVersion.slice(0, 32) : undefined,
  });
  void rec;
  res.status(200).json({ success: true });
};

const isRetryablePoolError = (err: unknown): boolean => {
  if (err instanceof AgentProcessStartError) {
    return err.statusCode === 503 || err.statusCode === 429 || err.statusCode === 502 || err.statusCode === 504;
  }
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return [
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    'ENOTFOUND',
    'UND_ERR_CONNECT_TIMEOUT',
  ].includes(String(code)) || (err instanceof Error && /timed out/i.test(err.message));
};

export interface SharedAgentLease {
  transport: AgentStdioTransport;
  runnerId: string;
}

export const startSharedAgentTransport = async (params: {
  stickyKey: string;
  transportOptions: Omit<AgentStdioTransportOptions, 'baseUrl' | 'token'>;
  onRunnerAssigned?: (runnerId: string) => void;
}): Promise<SharedAgentLease> => {
  const token = getSharedPoolToken();
  if (!token) throw new Error('Shared pool token is not configured');

  const registry = getPoolRegistry();
  const excluded = new Set<string>();
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_PLACEMENT_ATTEMPTS; attempt++) {
    const candidates = registry.candidates(params.stickyKey, excluded);
    if (candidates.length === 0) break;
    const chosen = candidates[0];
    const transport = new AgentStdioTransport({
      ...params.transportOptions,
      baseUrl: chosen.baseUrl,
      token,
    });
    try {
      await transport.start();
      registry.setSticky(params.stickyKey, chosen.runnerId);
      params.onRunnerAssigned?.(chosen.runnerId);
      return { transport, runnerId: chosen.runnerId };
    } catch (err) {
      lastError = err;
      await transport.close().catch(() => undefined);
      excluded.add(chosen.runnerId);
      registry.clearStickyForRunner(chosen.runnerId);
      if (!isRetryablePoolError(err)) {
        throw err;
      }
      logger.warn('Shared pool placement attempt failed, trying next runner', {
        runnerId: chosen.runnerId,
        attempt: attempt + 1,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (lastError) {
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
  throw new Error('No healthy shared pool runner available');
};

export interface SharedPoolProcessMetrics {
  memUsedMb: number;
  cpuPct?: number;
  pids?: number;
}

let rssCache: { at: number; byServer: Record<string, SharedPoolProcessMetrics> } | null = null;

export const collectSharedPoolProcessMetrics = async (): Promise<
  Record<string, SharedPoolProcessMetrics>
> => {
  if (rssCache && Date.now() - rssCache.at < 8_000) return rssCache.byServer;
  const token = getSharedPoolToken();
  if (!token) return {};
  const runners = getPoolRegistry()
    .list()
    .filter((r) => r.healthy && !r.draining)
    .slice(0, 8);
  const byServer: Record<string, SharedPoolProcessMetrics> = {};
  await Promise.all(
    runners.map(
      (runner) =>
        new Promise<void>((resolve) => {
          const url = new URL('/v1/processes', runner.baseUrl);
          const req = http.request(
            {
              protocol: url.protocol,
              hostname: url.hostname,
              port: url.port,
              path: url.pathname,
              method: 'GET',
              agent: false,
              headers: { Authorization: `Bearer ${token}` },
            },
            (res) => {
              const chunks: Buffer[] = [];
              let total = 0;
              res.on('data', (c: Buffer) => {
                total += c.length;
                if (total < 4 * 1024 * 1024) chunks.push(c);
              });
              res.on('end', () => {
                try {
                  const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
                    processes?: Array<{
                      processKey?: string;
                      rssMb?: number;
                      cpuPct?: number;
                      pids?: number;
                    }>;
                  };
                  for (const p of data.processes || []) {
                    const key = p.processKey || '';
                    const serverName = key.startsWith('srv:') ? key.slice(4).split('|')[0] : '';
                    if (!serverName) continue;
                    if (
                      typeof p.rssMb !== 'number' &&
                      typeof p.cpuPct !== 'number' &&
                      typeof p.pids !== 'number'
                    ) {
                      continue;
                    }
                    const agg = byServer[serverName] ?? { memUsedMb: 0 };
                    if (typeof p.rssMb === 'number') {
                      agg.memUsedMb = Math.round((agg.memUsedMb + p.rssMb) * 10) / 10;
                    }
                    if (typeof p.cpuPct === 'number') {
                      agg.cpuPct = Math.round(((agg.cpuPct ?? 0) + p.cpuPct) * 100) / 100;
                    }
                    if (typeof p.pids === 'number') {
                      agg.pids = (agg.pids ?? 0) + p.pids;
                    }
                    byServer[serverName] = agg;
                  }
                } catch { /* ignore */ }
                resolve();
              });
              res.on('error', () => resolve());
            },
          );
          req.setTimeout(4000, () => req.destroy());
          req.on('error', () => resolve());
          req.end();
        }),
    ),
  );
  rssCache = { at: Date.now(), byServer };
  return byServer;
};

export const collectSharedPoolProcessRss = async (): Promise<Record<string, number>> => {
  const metrics = await collectSharedPoolProcessMetrics();
  return Object.fromEntries(Object.entries(metrics).map(([name, value]) => [name, value.memUsedMb]));
};

export const waitForSharedPoolAvailable = async (timeoutMs = 12_000): Promise<boolean> => {
  const registry = getPoolRegistry();
  if (registry.isAvailable()) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    if (registry.isAvailable()) return true;
  }
  return registry.isAvailable();
};

export const resetSharedPoolForTest = (): void => {
  registrySingleton = null;
  rssCache = null;
};
