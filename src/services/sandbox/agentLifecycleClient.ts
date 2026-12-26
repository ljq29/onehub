import http from 'node:http';
import { resolveNpxPackageSpecs } from '../../utils/cacheUtils.js';
import { AgentProcessStartError } from './agentStdioTransport.js';
import { NPX_CACHE_CLEANER_SCRIPT } from './npxCacheCleanerScript.js';
import { logger } from '../../utils/logger.js';

export interface AgentLifecycleSnapshot {
  id: string;
  action: string;
  serverName: string;
  status: 'running' | 'awaiting-verify' | 'succeeded' | 'failed' | 'rolled-back';
  phase: string;
  logs: string[];
  error?: string;
  targetVersion?: string;
  previousVersion?: string;
  uvxRefresh?: boolean;
  removedEntries?: number;
  skippedInUse?: boolean;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
}

export interface AgentCapabilitiesInfo {
  agentVersion?: string;
  capabilities: string[];
}

export interface LifecycleStartParams {
  action: 'install' | 'upgrade' | 'reinstall' | 'pause' | 'resume' | 'uninstall' | 'restart';
  serverName: string;
  processKey?: string;
  principalHash?: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  targetVersion?: string;
  previousVersion?: string;
  graceMs?: number;
}

const requestJson = <T>(
  baseUrl: string,
  method: string,
  path: string,
  token: string,
  body?: unknown,
  timeoutMs = 15_000,
): Promise<{ status: number; data: T }> => {
  const url = new URL(baseUrl);
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8');
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        method,
        path,
        agent: false,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= 8 * 1024 * 1024) chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { error: text.slice(0, 300) };
          }
          resolve({ status: res.statusCode || 0, data: parsed as T });
        });
        res.on('error', reject);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Agent request timed out (${method} ${path})`)));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
};

const capabilityCache = new Map<string, { at: number; info: AgentCapabilitiesInfo }>();

export const getAgentCapabilities = async (
  baseUrl: string,
  token?: string,
): Promise<AgentCapabilitiesInfo> => {
  const cached = capabilityCache.get(baseUrl);
  if (cached && Date.now() - cached.at < 30_000) return cached.info;
  try {
    const url = new URL('/healthz', baseUrl);
    const res = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = http.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || undefined,
          path: url.pathname,
          method: 'GET',
          agent: false,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        },
        (r) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => resolve({ status: r.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }));
          r.on('error', reject);
        },
      );
      req.setTimeout(4000, () => req.destroy(new Error('healthz timeout')));
      req.on('error', reject);
      req.end();
    });
    const body = JSON.parse(res.text || '{}') as { agentVersion?: string; capabilities?: unknown };
    const info: AgentCapabilitiesInfo = {
      ...(typeof body.agentVersion === 'string' ? { agentVersion: body.agentVersion } : {}),
      capabilities: Array.isArray(body.capabilities) ? body.capabilities.map(String) : [],
    };
    capabilityCache.set(baseUrl, { at: Date.now(), info });
    return info;
  } catch {
    return { capabilities: [] };
  }
};

export const agentSupportsLifecycleV2 = async (
  baseUrl: string,
  token: string,
): Promise<boolean> => (await getAgentCapabilities(baseUrl, token)).capabilities.includes('lifecycle-v1');

export const clearAgentCache = async (
  baseUrl: string,
  token: string,
  params: { command: string; args: string[]; serverName?: string; principalHash?: string },
): Promise<{ removedEntries: number; skippedInUse: boolean }> => {
  const res = await requestJson<{ removedEntries?: number; skippedInUse?: boolean; error?: string }>(
    baseUrl,
    'POST',
    '/v1/cache/clear',
    token,
    params,
    60_000,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new AgentProcessStartError(res.data.error || `cache clear failed (HTTP ${res.status})`, res.status);
  }
  return {
    removedEntries: res.data.removedEntries || 0,
    skippedInUse: res.data.skippedInUse === true,
  };
};

export const startAgentLifecycle = async (
  baseUrl: string,
  token: string,
  params: LifecycleStartParams,
): Promise<{ operation: AgentLifecycleSnapshot; httpStatus: number }> => {
  const res = await requestJson<{ operation?: AgentLifecycleSnapshot; error?: string }>(
    baseUrl,
    'POST',
    '/v1/lifecycle',
    token,
    params,
    20_000,
  );
  if (res.status < 200 || res.status >= 300 || !res.data.operation) {
    throw new AgentProcessStartError(res.data.error || `lifecycle start failed (HTTP ${res.status})`, res.status);
  }
  return { operation: res.data.operation, httpStatus: res.status };
};

export const getAgentLifecycle = async (
  baseUrl: string,
  token: string,
  operationId: string,
): Promise<AgentLifecycleSnapshot | undefined> => {
  const res = await requestJson<{ operation?: AgentLifecycleSnapshot }>(
    baseUrl,
    'GET',
    `/v1/lifecycle/${operationId}`,
    token,
    undefined,
    10_000,
  );
  if (res.status === 404) return undefined;
  if (res.status < 200 || res.status >= 300 || !res.data.operation) {
    throw new Error(`agent lifecycle query failed (HTTP ${res.status})`);
  }
  return res.data.operation;
};

export const commitAgentLifecycle = async (
  baseUrl: string,
  token: string,
  operationId: string,
): Promise<AgentLifecycleSnapshot> => {
  const res = await requestJson<{ operation?: AgentLifecycleSnapshot; error?: string }>(
    baseUrl,
    'POST',
    `/v1/lifecycle/${operationId}/commit`,
    token,
    {},
    30_000,
  );
  if (res.status < 200 || res.status >= 300 || !res.data.operation) {
    throw new Error(res.data.error || `lifecycle commit failed (HTTP ${res.status})`);
  }
  return res.data.operation;
};

export const rollbackAgentLifecycle = async (
  baseUrl: string,
  token: string,
  operationId: string,
  reason?: string,
): Promise<AgentLifecycleSnapshot> => {
  const res = await requestJson<{ operation?: AgentLifecycleSnapshot; error?: string }>(
    baseUrl,
    'POST',
    `/v1/lifecycle/${operationId}/rollback`,
    token,
    { reason: reason || '' },
    30_000,
  );
  if (res.status < 200 || res.status >= 300 || !res.data.operation) {
    throw new Error(res.data.error || `lifecycle rollback failed (HTTP ${res.status})`);
  }
  return res.data.operation;
};

export const waitForAgentLifecyclePhase = async (
  baseUrl: string,
  token: string,
  operationId: string,
  targetStatuses: Array<AgentLifecycleSnapshot['status']>,
  timeoutMs: number,
): Promise<AgentLifecycleSnapshot> => {
  const deadline = Date.now() + timeoutMs;
  let last: AgentLifecycleSnapshot | undefined;
  while (Date.now() < deadline) {
    const op = await getAgentLifecycle(baseUrl, token, operationId).catch(() => undefined);
    if (op) {
      last = op;
      if (targetStatuses.includes(op.status)) return op;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(
    `Timed out waiting for sandbox lifecycle operation ${operationId} (last status: ${last?.status || 'unknown'}, phase: ${last?.phase || 'unknown'})`,
  );
};

export const legacyClearNpxOnRunner = async (
  baseUrl: string,
  token: string,
  args: string[],
): Promise<number> => {
  const specs = resolveNpxPackageSpecs(args);
  if (specs.length === 0) return 0;
  let createdId: string | undefined;
  try {
    let created: { status: number; data: { processId?: string; error?: string; code?: string } } | undefined;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      created = await requestJson<{ processId?: string; error?: string; code?: string }>(
        baseUrl,
        'POST',
        '/v1/processes',
        token,
        {
          command: 'node',
          args: ['-e', NPX_CACHE_CLEANER_SCRIPT, ...specs],
          processKey: `maint:${Date.now().toString(36)}`,
          uidClass: 'shared',
          maintenance: true,
        },
        15_000,
      );
      if (created.status === 201 && created.data.processId) break;
      if (created.status !== 503 && created.status !== 429) {
        throw new Error(created.data.error || `cache task spawn failed (HTTP ${created.status})`);
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
    if (!created?.data.processId) {
      throw new Error('cache task spawn exhausted capacity retries');
    }
    createdId = created.data.processId;
    return await new Promise<number>((resolve, reject) => {
      const url = new URL(baseUrl);
      const req = http.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || undefined,
          path: `/v1/processes/${createdId}/stream`,
          method: 'GET',
          agent: false,
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/x-ndjson' },
        },
        (res) => {
          let buf = '';
          let stderrTail = '';
          let stdoutTail = '';
          let done = false;
          const finish = (fn: () => void) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            try { req.destroy(); } catch { /* ignore */ }
            fn();
          };
          const handleLine = (line: string) => {
            if (!line.trim()) return;
            try {
              const frame = JSON.parse(line) as { type?: string; b64?: string; code?: number };
              if (frame.type === 'stdout' && frame.b64) {
                stdoutTail = (stdoutTail + Buffer.from(frame.b64, 'base64').toString('utf8')).slice(-2000);
              } else if (frame.type === 'stderr' && frame.b64) {
                stderrTail = (stderrTail + Buffer.from(frame.b64, 'base64').toString('utf8')).slice(-500);
              } else if (frame.type === 'exit') {
                const code = typeof frame.code === 'number' ? frame.code : -1;
                const match = stdoutTail.match(/CLEANED:(\d+)/);
                finish(() =>
                  code === 0
                    ? resolve(match ? Number(match[1]) : 0)
                    : reject(new Error(`cache task exited ${code}: ${stderrTail}`)),
                );
              }
            } catch { /* ignore malformed frame */ }
          };
          res.on('data', (chunk: Buffer) => {
            buf += chunk.toString('utf8');
            const parts = buf.split('\n');
            buf = parts.pop() || '';
            for (const line of parts) handleLine(line);
          });
          res.on('end', () => {
            handleLine(buf);
            finish(() => resolve(0));
          });
          res.on('error', (err) => finish(() => reject(err)));
        },
      );
      const timer = setTimeout(() => {
        req.destroy();
        reject(new Error('cache task timed out'));
      }, 60_000);
      req.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      req.end();
    });
  } catch (err) {
    logger.warn('Legacy sandbox cache task failed', {
      baseUrl,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  } finally {
    if (createdId) {
      await requestJson(baseUrl, 'DELETE', `/v1/processes/${createdId}`, token, undefined, 5_000).catch(
        () => undefined,
      );
    }
  }
};

export const resetAgentCapabilitiesCacheForTest = (): void => {
  capabilityCache.clear();
};
