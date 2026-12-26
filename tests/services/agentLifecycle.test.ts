import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cjsRequire = createRequire(path.join(process.cwd(), 'package.json'));
const { createAgent } = cjsRequire(path.join(process.cwd(), 'agent/agent.cjs')) as {
  createAgent: (opts: Record<string, unknown>) => {
    start: () => Promise<{ port: number }>;
    close: () => Promise<void>;
    shutdown: () => Promise<void>;
    server: http.Server;
    processes: Map<string, { exited: boolean; pid: number }>;
  };
};

const TOKEN = 'lifecycle-test-token';

const call = <T = Record<string, unknown>>(
  port: number,
  method: string,
  pathname: string,
  body?: unknown,
  authToken = TOKEN,
): Promise<{ status: number; body: T }> =>
  new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method,
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode || 0, body: (text ? JSON.parse(text) : {}) as T });
        });
        res.on('error', reject);
      },
    );
    req.setTimeout(20_000, () => req.destroy(new Error('test request timeout')));
    req.on('error', reject);
    req.end(payload);
  });

interface OpBody {
  ok: boolean;
  operation: {
    id: string;
    status: string;
    phase: string;
    logs: string[];
    error?: string;
    uvxRefresh?: boolean;
  };
}

const waitForStatus = async (
  port: number,
  id: string,
  statuses: string[],
  timeoutMs = 20_000,
): Promise<OpBody['operation']> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await call<OpBody>(port, 'GET', `/v1/lifecycle/${id}`);
    if (statuses.includes(res.body.operation.status)) return res.body.operation;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${statuses.join(',')} for op ${id}`);
};

const seedNpxCache = (home: string, hash: string, pkg: string, version: string) => {
  const dir = path.join(home, '.npm', '_npx', hash);
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ dependencies: { [pkg]: version } }),
  );
  fs.writeFileSync(path.join(dir, 'node_modules', 'version.txt'), version);
};

describe('agent lifecycle manager v2', () => {
  let tmp: string;
  let home: string;
  let dataDir: string;
  let npmBin: string;
  let agents: Array<{ close: () => Promise<void> }> = [];

  const startAgent = async (extraOpts: Record<string, unknown> = {}) => {
    const agent = createAgent({
      port: 0,
      token: TOKEN,
      homeDir: home,
      dataDir,
      npmBin,
      disconnectGraceMs: 60_000,
      ...extraOpts,
    });
    await agent.start();
    agents.push(agent);
    return { agent, port: (agent.server.address() as { port: number }).port };
  };

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onehub-agent-lc-'));
    home = path.join(tmp, 'home');
    dataDir = path.join(tmp, 'data');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    npmBin = path.join(tmp, 'fake-npm');
    fs.writeFileSync(
      npmBin,
      `#!${process.execPath}\nif (process.env.FAKE_NPM_FAIL === '1') { console.error('registry unreachable'); process.exit(1); }\nconsole.error('prefetched ' + process.argv.slice(2).join(' '));\n`,
    );
    fs.chmodSync(npmBin, 0o755);
    agents = [];
  });

  afterEach(async () => {
    for (const a of agents) await a.close().catch(() => undefined);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('exposes capabilities on /healthz and enforces bearer auth on lifecycle endpoints', async () => {
    const { port } = await startAgent();
    const hz = await call(port, 'GET', '/healthz', undefined, '');
    expect(hz.status).toBe(200);
    expect((hz.body as unknown as { agentVersion: string }).agentVersion).toBe('2');
    expect((hz.body as unknown as { capabilities: string[] }).capabilities).toContain('lifecycle-v1');

    const unauth = await call(port, 'GET', '/v1/lifecycle', undefined, '');
    expect(unauth.status).toBe(401);
  });

  it('runs two-phase upgrade with prefetch, backup, commit, and rollback restoring exact files', async () => {
    seedNpxCache(home, 'hashfoo', 'mcp-foo', '1.0.0');
    const { agent, port } = await startAgent();

    // Spawn a real sleeping MCP-like process tracked under serverName svc.
    const spawned = await call<{ processId: string }>(port, 'POST', '/v1/processes', {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      processKey: 'srv:svc|shared',
      serverName: 'svc',
    });
    expect(spawned.status).toBe(201);
    await new Promise((r) => setTimeout(r, 150));

    const start1 = await call<OpBody>(port, 'POST', '/v1/lifecycle', {
      action: 'upgrade',
      serverName: 'svc',
      command: 'npx',
      args: ['mcp-foo'],
      targetVersion: '1.1.0',
      previousVersion: '1.0.0',
      graceMs: 3000,
    });
    expect(start1.status).toBe(202);
    const ready1 = await waitForStatus(port, start1.body.operation.id, ['awaiting-verify']);
    expect(ready1.logs.some((l) => l.includes('mcp-foo@1.1.0'))).toBe(true);

    // All tracked child processes for svc were stopped and awaited before switching.
    const tracked = [...agent.processes.values()].filter((p) => !p.exited);
    expect(tracked.length).toBe(0);
    // Old _npx dir was moved to backup, not deleted.
    const entriesDuring = fs.readdirSync(path.join(home, '.npm', '_npx'));
    const backupEntry = entriesDuring.find((e) => e.startsWith('hashfoo-bak-'))!;
    expect(backupEntry).toBeTruthy();
    expect(fs.existsSync(path.join(home, '.npm', '_npx', 'hashfoo'))).toBe(false);

    // While awaiting Hub verification, Hub must be able to spawn the candidate process (no 409 lockout).
    const verifySpawn1 = await call(port, 'POST', '/v1/processes', {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      processKey: 'srv:svc|shared',
      serverName: 'svc',
    });
    expect(verifySpawn1.status).toBe(201);
    const verifyPid1 = (verifySpawn1.body as { processId: string }).processId;
    await call(port, 'DELETE', `/v1/processes/${verifyPid1}`);

    // Simulate a failed new install producing a broken directory then roll back.
    seedNpxCache(home, 'hashfoo', 'mcp-foo', '2.0.0-broken');
    const rb = await call<OpBody>(
      port,
      'POST',
      `/v1/lifecycle/${ready1.id}/rollback`,
      { reason: 'test rollback' },
    );
    expect(rb.status).toBe(200);
    expect(rb.body.operation.status).toBe('rolled-back');
    expect(
      fs.readFileSync(
        path.join(home, '.npm', '_npx', 'hashfoo', 'node_modules', 'version.txt'),
        'utf8',
      ),
    ).toBe('1.0.0');
    expect(fs.readdirSync(path.join(home, '.npm', '_npx'))).toEqual(['hashfoo']);

    // Second run: commit drops backup and keeps container/cache clean.
    seedNpxCache(home, 'hashfoo', 'mcp-foo', '1.0.0');
    const start2 = await call<OpBody>(port, 'POST', '/v1/lifecycle', {
      action: 'upgrade',
      serverName: 'svc',
      command: 'npx',
      args: ['mcp-foo'],
      graceMs: 2000,
    });
    const ready2 = await waitForStatus(port, start2.body.operation.id, ['awaiting-verify']);
    const cm = await call<OpBody>(port, 'POST', `/v1/lifecycle/${ready2.id}/commit`);
    expect(cm.body.operation.status).toBe('succeeded');
    expect(fs.readdirSync(path.join(home, '.npm', '_npx'))).toEqual([]);
  });

  it('leaves old process running and untouched when prefetch fails', async () => {
    seedNpxCache(home, 'hashkeep', 'mcp-keep', '1.0.0');
    const { port } = await startAgent({ npmBin: npmBin });
    // Use fake npm that fails via wrapper script setting env.
    const failBin = path.join(tmp, 'npm-fail');
    fs.writeFileSync(
      failBin,
      `#!${process.execPath}\nconsole.error('network down');\nprocess.exit(1);\n`,
    );
    fs.chmodSync(failBin, 0o755);
    await agents[0].close();
    const restarted = await startAgent({ npmBin: failBin });
    const p2 = restarted.port;

    await call(p2, 'POST', '/v1/processes', {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      processKey: 'srv:keep|shared',
      serverName: 'keep',
    });
    await new Promise((r) => setTimeout(r, 150));
    const start = await call<OpBody>(p2, 'POST', '/v1/lifecycle', {
      action: 'upgrade',
      serverName: 'keep',
      command: 'npx',
      args: ['mcp-keep'],
    });
    const failed = await waitForStatus(p2, start.body.operation.id, ['failed']);
    expect(failed.error).toContain('network down');
    // Old child process is still alive.
    const procs = await call<{ processes: Array<{ processKey: string }> }>(p2, 'GET', '/v1/processes');
    expect(procs.body.processes.length).toBe(1);
    expect(fs.existsSync(path.join(home, '.npm', '_npx', 'hashkeep'))).toBe(true);
  });

  it('pause stops processes and rejects new spawns with 423 until resume', async () => {
    const { port } = await startAgent();
    await call(port, 'POST', '/v1/processes', {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      serverName: 'pausable',
      processKey: 'srv:pausable|shared',
    });
    await new Promise((r) => setTimeout(r, 150));

    const pz = await call<OpBody>(port, 'POST', '/v1/lifecycle', {
      action: 'pause',
      serverName: 'pausable',
      command: 'npx',
      args: ['x'],
      graceMs: 2000,
    });
    expect(pz.status).toBe(200);
    expect(pz.body.operation.status).toBe('succeeded');

    const blocked = await call<{ code: string }>(port, 'POST', '/v1/processes', {
      command: process.execPath,
      args: ['-e', '1'],
      serverName: 'pausable',
      processKey: 'srv:pausable|shared',
    });
    expect(blocked.status).toBe(423);
    expect(blocked.body.code).toBe('paused');

    const rs = await call<OpBody>(port, 'POST', '/v1/lifecycle', {
      action: 'resume',
      serverName: 'pausable',
    });
    expect(rs.body.operation.status).toBe('succeeded');
    const okSpawn = await call(port, 'POST', '/v1/processes', {
      command: process.execPath,
      args: ['-e', '1'],
      serverName: 'pausable',
      processKey: 'srv:pausable|shared',
    });
    expect(okSpawn.status).toBe(201);
  });

  it('shutdown drains active child processes before exiting when they finish within timeout', async () => {
    const exitProcess = jest.fn();
    const { port } = await startAgent({
      exitProcess,
      // Drain completes as soon as child exits naturally (~500ms).
      drainTimeoutMs: 5000,
    });
    const marker = path.join(tmp, 'finished-marker');
    await call(port, 'POST', '/v1/processes', {
      command: process.execPath,
      args: ['-e', `setTimeout(() => { require('fs').writeFileSync(${JSON.stringify(marker)}, 'done'); }, 400);`],
      serverName: 'drainer',
      processKey: 'srv:drainer|shared',
    });
    await new Promise((r) => setTimeout(r, 100));
    const agent = agents[agents.length - 1] as unknown as { shutdown: () => Promise<void> };
    await agent.shutdown();
    expect(fs.existsSync(marker)).toBe(true);
    expect(exitProcess).toHaveBeenCalledWith(0);
    // Already closed by shutdown; remove from cleanup list to avoid double close issues (close is idempotent).
  }, 20_000);
});
