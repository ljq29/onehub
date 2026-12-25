import http from 'node:http';
import https from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';

export interface DockerEndpoint {
  socketPath?: string;
  host?: string;
  port?: number;
  protocol?: 'http:' | 'https:';
}

export class DockerApiError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'DockerApiError';
    this.statusCode = statusCode;
  }
}

export const parseDockerEndpoint = (dockerHost: string): DockerEndpoint => {
  const raw = (dockerHost || '').trim();
  if (!raw) return { socketPath: '/var/run/docker.sock' };
  if (raw.startsWith('unix://')) return { socketPath: raw.slice('unix://'.length) };
  if (raw.startsWith('/')) return { socketPath: raw };
  const url = new URL(raw.includes('://') ? raw : `http://${raw}`);
  return {
    host: url.hostname,
    port: Number(url.port || (url.protocol === 'https:' ? 2376 : 2375)),
    protocol: url.protocol === 'https:' ? 'https:' : 'http:',
  };
};

export interface DockerContainerSummary {
  Id: string;
  Names?: string[];
  Image?: string;
  State?: string;
  Status?: string;
  Labels?: Record<string, string>;
}

export interface DockerContainerInspect {
  Id?: string;
  Name?: string;
  State?: {
    Status?: string;
    Running?: boolean;
    ExitCode?: number;
    OOMKilled?: boolean;
    StartedAt?: string;
  };
  Config?: { Cmd?: string[]; Labels?: Record<string, string>; Image?: string };
  NetworkSettings?: {
    Ports?: Record<string, Array<{ HostIp?: string; HostPort?: string }> | null>;
  };
}

export interface DockerNetworkSummary {
  Id: string;
  Name?: string;
  Labels?: Record<string, string>;
}

interface RawResponse {
  statusCode: number;
  body: Buffer;
}

const splitImageRef = (image: string): { name: string; tag: string } => {
  const lastSlash = image.lastIndexOf('/');
  const lastColon = image.lastIndexOf(':');
  if (lastColon > lastSlash) {
    return { name: image.slice(0, lastColon), tag: image.slice(lastColon + 1) };
  }
  return { name: image, tag: 'latest' };
};

export interface DockerContainerStats {
  memUsedBytes: number;
  memLimitBytes: number;
  cpuPct: number;
  pids: number;
}

export interface DockerSystemDfSummary {
  imagesSizeBytes: number;
  volumesSizeBytes: number;
}

export class DockerEngineClient {
  private endpoint: DockerEndpoint;

  constructor(dockerHost: string) {
    this.endpoint = parseDockerEndpoint(dockerHost);
  }

  private send(
    method: string,
    path: string,
    body?: string,
    timeoutMs = 30_000,
  ): Promise<RawResponse> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : Buffer.from(body, 'utf8');
      const headers: Record<string, string> = {};
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = String(payload.length);
      }
      const mod = this.endpoint.protocol === 'https:' ? https : http;
      const options = this.endpoint.socketPath
        ? { method, path, headers, socketPath: this.endpoint.socketPath }
        : {
            method,
            path,
            headers,
            host: this.endpoint.host,
            port: this.endpoint.port,
            protocol: this.endpoint.protocol,
          };
      const req = mod.request(options, (res: IncomingMessage) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks) }),
        );
        res.on('error', reject);
      });
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Docker API timeout after ${timeoutMs}ms: ${method} ${path}`));
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  private static errorMessage(statusCode: number, body: Buffer): string {
    const text = body.toString('utf8');
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.message === 'string') return parsed.message;
    } catch {
      // non-JSON error body
    }
    return text.trim() || `Docker API returned ${statusCode}`;
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
    options: { allowNotFound?: boolean; timeoutMs?: number } = {},
  ): Promise<T | null> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const res = await this.send(method, path, payload, options.timeoutMs);
    if (options.allowNotFound && res.statusCode === 404) return null;
    if (res.statusCode < 200 || res.statusCode >= 300) {
      // 304 Not Modified is a success for start/stop of already-transitioned containers.
      if (res.statusCode !== 304) {
        throw new DockerApiError(DockerEngineClient.errorMessage(res.statusCode, res.body), res.statusCode);
      }
    }
    if (res.body.length === 0) return null;
    const text = res.body.toString('utf8');
    try {
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  async ping(): Promise<void> {
    await this.requestJson('GET', '/_ping');
  }

  async inspectImage(image: string): Promise<boolean> {
    const res = await this.requestJson<unknown>(
      'GET',
      `/images/${encodeURIComponent(image)}/json`,
      undefined,
      { allowNotFound: true },
    );
    return res !== null;
  }

  async pullImage(image: string): Promise<void> {
    const { name, tag } = splitImageRef(image);
    const res = await this.send(
      'POST',
      `/images/create?fromImage=${encodeURIComponent(name)}&tag=${encodeURIComponent(tag)}`,
      undefined,
      10 * 60 * 1000,
    );
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new DockerApiError(DockerEngineClient.errorMessage(res.statusCode, res.body), res.statusCode);
    }
    for (const line of res.body.toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (msg && typeof msg.error === 'string') {
          throw new DockerApiError(`Failed to pull image ${image}: ${msg.error}`, 500);
        }
      } catch (error) {
        if (error instanceof DockerApiError) throw error;
      }
    }
  }

  async listContainers(labelFilters: string[]): Promise<DockerContainerSummary[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: labelFilters }));
    return (
      (await this.requestJson<DockerContainerSummary[]>(
        'GET',
        `/containers/json?all=1&filters=${filters}`,
      )) ?? []
    );
  }

  async inspectContainer(id: string): Promise<DockerContainerInspect | null> {
    return await this.requestJson<DockerContainerInspect>(
      'GET',
      `/containers/${encodeURIComponent(id)}/json`,
      undefined,
      { allowNotFound: true },
    );
  }

  async createContainer(
    name: string,
    config: unknown,
  ): Promise<{ Id: string }> {
    const res = await this.requestJson<{ Id: string }>(
      'POST',
      `/containers/create?name=${encodeURIComponent(name)}`,
      config,
      { timeoutMs: 120_000 },
    );
    if (!res?.Id) throw new DockerApiError('Docker did not return a container id', 500);
    return res;
  }

  async startContainer(id: string): Promise<void> {
    await this.requestJson('POST', `/containers/${encodeURIComponent(id)}/start`, undefined, {
      timeoutMs: 120_000,
    });
  }

  async stopContainer(id: string, timeoutSeconds = 5): Promise<void> {
    await this.requestJson(
      'POST',
      `/containers/${encodeURIComponent(id)}/stop?t=${timeoutSeconds}`,
      undefined,
      { allowNotFound: true, timeoutMs: 30_000 },
    );
  }

  async removeContainer(id: string, force = true): Promise<void> {
    await this.requestJson(
      'DELETE',
      `/containers/${encodeURIComponent(id)}?force=${force ? 'true' : 'false'}&v=0`,
      undefined,
      { allowNotFound: true, timeoutMs: 30_000 },
    );
  }

  async inspectVolume(name: string): Promise<unknown | null> {
    return await this.requestJson('GET', `/volumes/${encodeURIComponent(name)}`, undefined, {
      allowNotFound: true,
    });
  }

  async createVolume(name: string, labels: Record<string, string>): Promise<void> {
    await this.requestJson(
      'POST',
      '/volumes/create',
      { Name: name, Labels: labels },
      { timeoutMs: 30_000 },
    );
  }

  async removeVolume(name: string): Promise<void> {
    await this.requestJson(
      'DELETE',
      `/volumes/${encodeURIComponent(name)}?force=true`,
      undefined,
      { allowNotFound: true, timeoutMs: 30_000 },
    );
  }

  async listNetworks(labelFilters: string[]): Promise<DockerNetworkSummary[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: labelFilters }));
    return (
      (await this.requestJson<DockerNetworkSummary[]>('GET', `/networks?filters=${filters}`)) ?? []
    );
  }

  async createNetwork(name: string, labels: Record<string, string>): Promise<string> {
    const res = await this.requestJson<{ Id?: string }>(
      'POST',
      '/networks/create',
      { Name: name, Driver: 'bridge', CheckDuplicate: true, Labels: labels },
      { timeoutMs: 30_000 },
    );
    if (!res?.Id) throw new DockerApiError('Docker did not return a network id', 500);
    return res.Id;
  }

  async removeNetwork(id: string): Promise<void> {
    await this.requestJson('DELETE', `/networks/${encodeURIComponent(id)}`, undefined, {
      allowNotFound: true,
      timeoutMs: 30_000,
    });
  }

  private static decodeDockerFrames(buffer: Buffer): string {
    const chunks: Buffer[] = [];
    let offset = 0;
    while (buffer.length - offset >= 8) {
      const type = buffer[offset];
      if (type > 2 || buffer[offset + 1] !== 0 || buffer[offset + 2] !== 0 || buffer[offset + 3] !== 0) {
        return buffer.toString('utf8');
      }
      const size = buffer.readUInt32BE(offset + 4);
      if (buffer.length - offset < 8 + size) break;
      chunks.push(buffer.subarray(offset + 8, offset + 8 + size));
      offset += 8 + size;
    }
    if (chunks.length === 0) return buffer.toString('utf8');
    return Buffer.concat(chunks).toString('utf8');
  }

  async containerLogsTail(id: string, tail = 50): Promise<string> {
    const res = await this.send(
      'GET',
      `/containers/${encodeURIComponent(id)}/logs?stdout=1&stderr=1&tail=${tail}`,
      undefined,
      15_000,
    );
    return DockerEngineClient.decodeDockerFrames(res.body);
  }

  async containerStats(id: string): Promise<DockerContainerStats | null> {
    const stats = await this.requestJson<any>(
      'GET',
      `/containers/${encodeURIComponent(id)}/stats?stream=false`,
      undefined,
      { timeoutMs: 20_000 },
    );
    if (!stats) return null;
    const memory = stats.memory_stats ?? {};
    const memoryStats = memory.stats ?? {};
    const rawUsage = Number(memory.usage ?? 0);
    const cache = Number(
      memoryStats.total_inactive_file ?? memoryStats.inactive_file ?? memoryStats.cache ?? 0,
    );
    const memUsedBytes = Math.max(0, rawUsage - (Number.isFinite(cache) ? cache : 0));
    const memLimitBytes = Number(memory.limit ?? 0);
    const cpu = stats.cpu_stats ?? {};
    const preCpu = stats.precpu_stats ?? {};
    const cpuDelta =
      Number(cpu.cpu_usage?.total_usage ?? 0) - Number(preCpu.cpu_usage?.total_usage ?? 0);
    const systemDelta =
      Number(cpu.system_cpu_usage ?? 0) - Number(preCpu.system_cpu_usage ?? 0);
    const onlineCpus = Number(cpu.online_cpus ?? 1) || 1;
    const cpuPct =
      cpuDelta > 0 && systemDelta > 0 ? (cpuDelta / systemDelta) * onlineCpus * 100 : 0;
    const pids = Number(stats.pids_stats?.current ?? 0);
    return {
      memUsedBytes,
      memLimitBytes: Number.isFinite(memLimitBytes) ? memLimitBytes : 0,
      cpuPct: Math.round(cpuPct * 100) / 100,
      pids: Number.isFinite(pids) ? pids : 0,
    };
  }

  async systemDfSummary(): Promise<DockerSystemDfSummary | null> {
    const df = await this.requestJson<any>('GET', '/system/df', undefined, {
      timeoutMs: 30_000,
    });
    if (!df) return null;
    const layersSize = Number(df.LayersSize ?? 0);
    const imagesSizeBytes =
      layersSize > 0
        ? layersSize
        : (Array.isArray(df.Images) ? df.Images : []).reduce(
            (sum: number, image: any) => sum + Number(image?.Size ?? 0),
            0,
          );
    const volumesSizeBytes = (Array.isArray(df.Volumes) ? df.Volumes : []).reduce(
      (sum: number, volume: any) => sum + Number(volume?.UsageData?.Size ?? 0),
      0,
    );
    return {
      imagesSizeBytes: Math.max(0, imagesSizeBytes),
      volumesSizeBytes: Math.max(0, volumesSizeBytes),
    };
  }

  followContainerLogs(id: string, onLine: (line: string) => void): { stop: () => void } {
    let stopped = false;
    let response: IncomingMessage | undefined;
    let pending = Buffer.alloc(0);
    let lineBuffer = '';
    const consume = (text: string) => {
      lineBuffer += text;
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.replace(/\r$/, '');
        if (line) onLine(line);
      }
    };
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleReconnect = () => {
      if (stopped || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = undefined;
        if (!stopped) start();
      }, 5000);
      reconnectTimer.unref?.();
    };
    const start = () => {
      if (stopped) return;
      const mod = this.endpoint.protocol === 'https:' ? https : http;
      const options = this.endpoint.socketPath
        ? {
            method: 'GET',
            path: `/containers/${encodeURIComponent(id)}/logs?follow=1&stdout=1&stderr=1&tail=100`,
            socketPath: this.endpoint.socketPath,
          }
        : {
            method: 'GET',
            path: `/containers/${encodeURIComponent(id)}/logs?follow=1&stdout=1&stderr=1&tail=100`,
            host: this.endpoint.host,
            port: this.endpoint.port,
            protocol: this.endpoint.protocol,
          };
      const req: ClientRequest = mod.request(options, (res: IncomingMessage) => {
        response = res;
        res.on('data', (chunk: Buffer) => {
          pending = Buffer.concat([pending, chunk]);
          let offset = 0;
          const payloads: Buffer[] = [];
          while (pending.length - offset >= 8) {
            const type = pending[offset];
            if (
              type > 2 ||
              pending[offset + 1] !== 0 ||
              pending[offset + 2] !== 0 ||
              pending[offset + 3] !== 0
            ) {
              // Non-multiplexed stream: forward raw text.
              consume(pending.toString('utf8'));
              pending = Buffer.alloc(0);
              return;
            }
            const size = pending.readUInt32BE(offset + 4);
            if (pending.length - offset < 8 + size) break;
            payloads.push(pending.subarray(offset + 8, offset + 8 + size));
            offset += 8 + size;
          }
          if (offset > 0) {
            pending = pending.subarray(offset);
            if (payloads.length > 0) consume(Buffer.concat(payloads).toString('utf8'));
          }
        });
        res.on('end', scheduleReconnect);
        res.on('error', scheduleReconnect);
      });
      req.on('error', scheduleReconnect);
      req.end();
    };
    start();
    return {
      stop: () => {
        stopped = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        try {
          response?.destroy();
        } catch {
          // ignore
        }
      },
    };
  }
}
