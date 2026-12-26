import http from 'node:http';
import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/client';

export interface AgentSpawnRequest {
  processKey: string;
  serverName?: string;
  runnerCommand?: string;
  runnerArgs?: string[];
  uidClass: 'shared' | 'personal';
  principalHash?: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
}

export interface AgentStdioTransportOptions {
  baseUrl: string;
  token: string;
  spawnRequest: AgentSpawnRequest;
  serverName: string;
  maxBufferSize?: number;
  isPersonal?: boolean;
  onClosed?: () => void;
  onStderrLine?: (line: string) => void;
  onLog?: (message: string, fields?: Record<string, unknown>) => void;
}

export interface AgentProcessSnapshot {
  processId: string;
  processKey?: string;
  serverName?: string;
  pid?: number;
  rssMb?: number;
  cpuPct?: number;
  pids?: number;
  packageName?: string;
  packageVersion?: string;
  packageVersionSource?: string;
}

export class AgentProcessStartError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'AgentProcessStartError';
  }
}

const splitLines = (buffer: Buffer): { lines: Buffer[]; rest: Buffer } => {
  const lines: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] === 0x0a) {
      const end = i > start && buffer[i - 1] === 0x0d ? i - 1 : i;
      lines.push(buffer.subarray(start, end));
      start = i + 1;
    }
  }
  return { lines, rest: buffer.subarray(start) };
};

const requestRaw = (
  baseUrl: string,
  method: string,
  path: string,
  token: string,
  body?: Buffer,
  timeoutMs = 15_000,
  onResponse?: (res: http.IncomingMessage) => void,
): Promise<{ status: number; body: Buffer; res: http.IncomingMessage }> => {
  const url = new URL(baseUrl);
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
          ...(body
            ? {
                'Content-Type': 'application/octet-stream',
                'Content-Length': body.length,
              }
            : {}),
        },
      },
      (res) => {
        if (onResponse) {
          onResponse(res);
          resolve({ status: res.statusCode || 0, body: Buffer.alloc(0), res });
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks), res }));
        res.on('error', reject);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Agent request timed out (${method} ${path})`)));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
};

export class AgentStdioTransport implements Transport {
  public onclose?: () => void;
  public onerror?: (error: Error) => void;
  private _onmessage?: (message: JSONRPCMessage) => void;
  private pendingMessages: JSONRPCMessage[] = [];
  public sessionId?: string;
  // Deliberately do NOT expose a `.pid` field: Hub's local process-tree cleanup
  // reads `.pid` on transports, and a remote child PID could collide with a local PID.

  private readonly options: AgentStdioTransportOptions;
  private processId?: string;
  private streamReq?: http.ClientRequest;
  private streamRes?: http.IncomingMessage;
  private startPromise?: Promise<void>;
  private sendChain: Promise<void> = Promise.resolve();
  private closed = false;
  private closeNotified = false;
  private closePromise?: Promise<void>;
  private ndjsonBuf: Buffer = Buffer.alloc(0);
  private stdoutBuf: Buffer = Buffer.alloc(0);
  private stderrBuf: Buffer = Buffer.alloc(0);

  get onmessage(): ((message: JSONRPCMessage) => void) | undefined {
    return this._onmessage;
  }

  set onmessage(fn: ((message: JSONRPCMessage) => void) | undefined) {
    this._onmessage = fn;
    if (fn && this.pendingMessages.length > 0) {
      const queued = this.pendingMessages;
      this.pendingMessages = [];
      for (const m of queued) fn(m);
    }
  }

  private emitMessage(msg: JSONRPCMessage): void {
    if (this._onmessage) this._onmessage(msg);
    else this.pendingMessages.push(msg);
  }

  constructor(options: AgentStdioTransportOptions) {
    this.options = options;
  }

  get remoteProcessId(): string | undefined {
    return this.processId;
  }

  async getProcessSnapshot(): Promise<AgentProcessSnapshot | undefined> {
    if (this.closed || !this.processId) return undefined;
    try {
      const { status, body } = await requestRaw(
        this.options.baseUrl,
        'GET',
        '/v1/processes',
        this.options.token,
        undefined,
        5_000,
      );
      if (status < 200 || status >= 300) return undefined;
      const parsed = JSON.parse(body.toString('utf8')) as { processes?: AgentProcessSnapshot[] };
      if (!Array.isArray(parsed.processes)) return undefined;
      return parsed.processes.find((entry) => entry?.processId === this.processId);
    } catch {
      return undefined;
    }
  }

  start(): Promise<void> {
    if (!this.startPromise) {
      this.startPromise = this.doStart().catch((err) => {
        this.startPromise = undefined;
        throw err;
      });
    }
    return this.startPromise;
  }

  private async doStart(): Promise<void> {
    const payload = Buffer.from(
      JSON.stringify({ serverName: this.options.serverName, ...this.options.spawnRequest }),
      'utf8',
    );
    const { status, body } = await requestRaw(
      this.options.baseUrl,
      'POST',
      '/v1/processes',
      this.options.token,
      payload,
      20_000,
    );
    if (status < 200 || status >= 300) {
      let code: string | undefined;
      let message = `Agent spawn failed (HTTP ${status})`;
      try {
        const parsed = JSON.parse(body.toString('utf8'));
        if (parsed?.code) code = parsed.code;
        if (parsed?.error) message = `${message}: ${String(parsed.error).slice(0, 200)}`;
      } catch { /* ignore */ }
      throw new AgentProcessStartError(message, status, code);
    }

    const created = JSON.parse(body.toString('utf8')) as { processId?: string };
    if (!created.processId) {
      throw new AgentProcessStartError('Agent did not return processId', 500);
    }
    if (this.closed) {
      await this.deleteRemote(created.processId);
      throw new Error('AgentStdioTransport closed before stream started');
    }
    this.processId = created.processId;

    const url = new URL(this.options.baseUrl);
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || undefined,
          method: 'GET',
          path: `/v1/processes/${this.processId}/stream`,
          agent: false,
          headers: { Authorization: `Bearer ${this.options.token}`, Accept: 'application/x-ndjson' },
        },
        (res) => {
          if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
            res.resume();
            reject(new AgentProcessStartError(`Agent stream failed (HTTP ${res.statusCode})`, res.statusCode || 500));
            return;
          }
          this.streamRes = res;
          res.on('data', (chunk: Buffer) => this.onNdjsonChunk(chunk));
          res.on('end', () => this.handleRemoteClosed());
          res.on('error', (err) => {
            if (!this.closed) this.handleRemoteClosed(err);
          });
          res.on('close', () => this.handleRemoteClosed());
          resolve();
        },
      );
      req.setTimeout(20_000, () => {
        if (!this.streamRes) req.destroy(new Error('Agent stream connect timeout'));
      });
      req.on('error', (err) => {
        if (!this.streamRes) reject(err);
        else if (!this.closed) this.handleRemoteClosed(err);
      });
      this.streamReq = req;
      req.end();
    });
  }

  private onNdjsonChunk(chunk: Buffer): void {
    this.ndjsonBuf = Buffer.concat([this.ndjsonBuf, chunk]);
    if (this.ndjsonBuf.length > 64 * 1024 * 1024) {
      this.handleRemoteClosed(new Error('Agent event frame buffer overflow'));
      return;
    }
    const { lines, rest } = splitLines(this.ndjsonBuf);
    this.ndjsonBuf = rest;
    for (const line of lines) {
      if (line.length === 0) continue;
      try {
        const frame = JSON.parse(line.toString('utf8'));
        if (frame.type === 'stdout' && typeof frame.b64 === 'string') {
          this.onStdoutBytes(Buffer.from(frame.b64, 'base64'));
        } else if (frame.type === 'stderr' && typeof frame.b64 === 'string') {
          this.onStderrBytes(Buffer.from(frame.b64, 'base64'));
        } else if (frame.type === 'exit') {
          this.handleRemoteClosed();
        } else if (frame.type === 'spawn-error') {
          this.onerror?.(new Error(`Agent spawn error: ${String(frame.message || 'unknown')}`));
          this.handleRemoteClosed();
        }
      } catch (err) {
        this.onerror?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private onStdoutBytes(bytes: Buffer): void {
    this.stdoutBuf = Buffer.concat([this.stdoutBuf, bytes]);
    const max = this.options.maxBufferSize ?? 10 * 1024 * 1024;
    if (this.stdoutBuf.length > Math.max(max * 2, max + 1024 * 1024)) {
      this.onerror?.(new Error('Agent stdout buffer exceeded maxBufferSize'));
      this.handleRemoteClosed(new Error('maxBufferSize exceeded'));
      return;
    }
    const { lines, rest } = splitLines(this.stdoutBuf);
    this.stdoutBuf = rest;
    for (const line of lines) {
      if (line.length === 0) continue;
      try {
        const msg = JSON.parse(line.toString('utf8')) as JSONRPCMessage;
        this.emitMessage(msg);
      } catch (err) {
        this.onerror?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private onStderrBytes(bytes: Buffer): void {
    if (this.options.isPersonal) return;
    this.stderrBuf = Buffer.concat([this.stderrBuf, bytes]);
    const { lines, rest } = splitLines(this.stderrBuf);
    this.stderrBuf = rest;
    for (const line of lines) {
      if (line.length === 0) continue;
      try { this.options.onStderrLine?.(line.toString('utf8')); } catch { /* ignore */ }
    }
  }

  send(message: JSONRPCMessage): Promise<void> {
    if (this.closed || !this.processId) {
      return Promise.reject(new Error('AgentStdioTransport is not running'));
    }
    const max = this.options.maxBufferSize ?? 10 * 1024 * 1024;
    const data = Buffer.from(JSON.stringify(message) + '\n', 'utf8');
    if (data.length > max) {
      return Promise.reject(new Error(`MCP message exceeds maxBufferSize (${data.length} > ${max})`));
    }
    const run = () => this.postStdin(data);
    const next = this.sendChain.then(run, run);
    this.sendChain = next.catch(() => undefined);
    return next.catch((err) => {
      const e = err instanceof Error ? err : new Error(String(err));
      this.onerror?.(e);
      throw e;
    });
  }

  private async postStdin(data: Buffer): Promise<void> {
    if (this.closed || !this.processId) throw new Error('AgentStdioTransport is closed');
    const { status } = await requestRaw(
      this.options.baseUrl,
      'POST',
      `/v1/processes/${this.processId}/stdin`,
      this.options.token,
      data,
      15_000,
    );
    if (status < 200 || status >= 300) {
      throw new Error(`Agent stdin write failed (HTTP ${status})`);
    }
  }

  private async deleteRemote(processId: string): Promise<void> {
    try {
      await requestRaw(
        this.options.baseUrl,
        'DELETE',
        `/v1/processes/${processId}`,
        this.options.token,
        undefined,
        5_000,
      );
    } catch { /* ignore */ }
  }

  close(): Promise<void> {
    if (!this.closePromise) {
      this.closePromise = (async () => {
        this.closed = true;
        try { this.streamReq?.destroy(); } catch { /* ignore */ }
        try { this.streamRes?.destroy(); } catch { /* ignore */ }
        if (this.processId) await this.deleteRemote(this.processId);
        this.notifyClose();
      })();
    }
    return this.closePromise;
  }

  private handleRemoteClosed(err?: Error): void {
    if (this.closed) return;
    this.closed = true;
    try { this.streamReq?.destroy(); } catch { /* ignore */ }
    if (err) this.onerror?.(err);
    if (this.processId) void this.deleteRemote(this.processId);
    this.notifyClose();
  }

  private notifyClose(): void {
    if (this.closeNotified) return;
    this.closeNotified = true;
    try { this.options.onClosed?.(); } catch { /* ignore */ }
    try { this.onclose?.(); } catch { /* ignore */ }
  }
}
