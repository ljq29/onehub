import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentStdioTransport, AgentProcessStartError } from '../../src/services/sandbox/agentStdioTransport.js';

const { createAgent } = createRequire(path.join(process.cwd(), 'package.json'))(path.join(process.cwd(), 'agent/agent.cjs')) as {
  createAgent: (opts: Record<string, unknown>) => {
    start: () => Promise<{ port: number }>;
    close: () => Promise<void>;
    processes: Map<string, unknown>;
  };
};

const TOKEN = 'test-agent-secret-token-123';

const echoScript = `
const { StringDecoder } = require('string_decoder');
const decoder = new StringDecoder('utf8');
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += decoder.write(chunk);
  let idx;
  while ((idx = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, idx);
    buf = buf.slice(idx + 1);
    if (!line.trim()) continue;
    const req = JSON.parse(line);
    if (req.method === 'envcheck') {
      const env = {};
      for (const k of (req.envKeys || [])) env[k] = process.env[k] || null;
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: env }) + '\\n');
    } else {
      const out = JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { text: req.params?.text ?? '' } }) + '\\n';
      process.stdout.write(out);
    }
  }
});
process.stderr.write('stderr-secret-line\\n');
`;

const startAgent = async (opts: Record<string, unknown> = {}) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onehub-agent-test-'));
  const agent = createAgent({
    port: 0,
    token: TOKEN,
    dataDir: path.join(tmp, 'data'),
    homeDir: path.join(tmp, 'home'),
    maxProcesses: 10,
    disconnectGraceMs: 400,
    ...opts,
  });
  const addr = await agent.start();
  return {
    agent,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    tmp,
    cleanup: async () => {
      await agent.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
};

describe('AgentStdioTransport against real Agent HTTP server', () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  const makeHarness = async (opts: Record<string, unknown> = {}) => {
    const h = await startAgent(opts);
    cleanups.push(h.cleanup);
    return h;
  };

  it('performs bidirectional JSON-RPC roundtrip and concurrent sends in order', async () => {
    const h = await makeHarness();
    const received: any[] = [];
    const t = new AgentStdioTransport({
      baseUrl: h.baseUrl,
      token: TOKEN,
      serverName: 'echo',
      spawnRequest: { processKey: 'srv:echo|s', uidClass: 'shared', command: process.execPath, args: ['-e', echoScript], env: {} },
      isPersonal: false,
    });
    t.onmessage = (m) => received.push(m);
    await t.start();

    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        t.send({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { text: `msg-${i}` } } as any),
      ),
    );
    await new Promise((r) => setTimeout(r, 600));
    expect(received).toHaveLength(30);
    const ids = received.map((r) => r.id).sort((a, b) => a - b);
    expect(ids).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    for (const r of received) {
      expect(r.result.text).toBe(`msg-${r.id - 1}`);
    }

    await t.close();
    await t.close();
    await new Promise((r) => setTimeout(r, 200));
    const r = await fetch(`${h.baseUrl}/v1/processes`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    const list = await r.json();
    expect(list.processes).toHaveLength(0);
  });

  it('handles large Unicode payloads split across chunks without corruption', async () => {
    const h = await makeHarness();
    const messages: any[] = [];
    const t = new AgentStdioTransport({
      baseUrl: h.baseUrl,
      token: TOKEN,
      serverName: 'big',
      spawnRequest: { processKey: 'srv:big|s', uidClass: 'shared', command: process.execPath, args: ['-e', echoScript], env: {} },
    });
    t.onmessage = (m) => messages.push(m);
    await t.start();
    const payload = '中文😀🚀'.repeat(25000); // ~225 KB multi-byte payload
    await t.send({ jsonrpc: '2.0', id: 99, method: 'echo', params: { text: payload } } as any);
    await new Promise((r) => setTimeout(r, 1200));
    expect(messages).toHaveLength(1);
    expect(messages[0].result.text.length).toBe(payload.length);
    expect(messages[0].result.text === payload).toBe(true);
    await t.close();
  });

  it('never leaks Agent token to child environment and suppresses personal stderr', async () => {
    const h = await makeHarness();
    const messages: any[] = [];
    const stderrLines: string[] = [];
    const t = new AgentStdioTransport({
      baseUrl: h.baseUrl,
      token: TOKEN,
      serverName: 'personal',
      isPersonal: true,
      onStderrLine: (l) => stderrLines.push(l),
      spawnRequest: {
        processKey: 'srv:personal|p',
        uidClass: 'shared',
        command: process.execPath,
        args: ['-e', echoScript],
        env: { PERSONAL_KEY: 'my-bound-key' },
      },
    });
    t.onmessage = (m) => messages.push(m);
    await t.start();
    await t.send({ jsonrpc: '2.0', id: 1, method: 'envcheck', envKeys: ['AGENT_TOKEN', 'PERSONAL_KEY', 'HOME'] } as any);
    await new Promise((r) => setTimeout(r, 600));
    expect(messages[0].result.AGENT_TOKEN).toBeNull();
    expect(messages[0].result.PERSONAL_KEY).toBe('my-bound-key');
    expect(typeof messages[0].result.HOME).toBe('string');
    expect(stderrLines).toHaveLength(0);
    await t.close();
  });

  it('reaps orphaned child process when event stream disconnects', async () => {
    const h = await makeHarness({ disconnectGraceMs: 300 });
    // Spawn a long-sleeping child directly via HTTP
    const createRes = await fetch(`${h.baseUrl}/v1/processes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], uidClass: 'shared' }),
    });
    const { processId } = await createRes.json();
    const streamRes = await fetch(`${h.baseUrl}/v1/processes/${processId}/stream`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    // Read first chunk? We do not need chunks: cancel body immediately to simulate crash/disconnect
    await streamRes.body?.cancel();

    await new Promise((r) => setTimeout(r, 1200));
    const listRes = await fetch(`${h.baseUrl}/v1/processes`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    const list = await listRes.json();
    expect(list.processes.find((p: any) => p.processId === processId)).toBeUndefined();
  }, 15000);

  it('rejects spawn with 503 no_capacity when maxProcesses reached', async () => {
    const h = await makeHarness({ maxProcesses: 1 });
    const t1 = new AgentStdioTransport({
      baseUrl: h.baseUrl,
      token: TOKEN,
      serverName: 'one',
      spawnRequest: { processKey: 'srv:one|s', uidClass: 'shared', command: process.execPath, args: ['-e', 'setInterval(() => {},1000)'], env: {} },
    });
    await t1.start();
    const t2 = new AgentStdioTransport({
      baseUrl: h.baseUrl,
      token: TOKEN,
      serverName: 'two',
      spawnRequest: { processKey: 'srv:two|s', uidClass: 'shared', command: process.execPath, args: ['-e', 'setInterval(() => {},1000)'], env: {} },
    });
    await expect(t2.start()).rejects.toMatchObject({
      name: 'AgentProcessStartError',
      statusCode: 503,
    });
    await expect(t2.start()).rejects.toBeInstanceOf(AgentProcessStartError);
    await t1.close();
    await t2.close();
  });

  it('background heartbeat loop sends runnerId and non-empty stats payload', async () => {
    const payloads: any[] = [];
    const recv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        payloads.push(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      });
    });
    await new Promise<void>((r) => recv.listen(0, '127.0.0.1', () => r()));
    const rport = (recv.address() as any).port;
    const h = await makeHarness({
      registerUrl: `http://127.0.0.1:${rport}/hb`,
      heartbeatIntervalMs: 200,
    });
    try {
      await new Promise((r) => setTimeout(r, 900));
      expect(payloads.length).toBeGreaterThanOrEqual(2);
      for (const p of payloads) {
        expect(typeof p.runnerId).toBe('string');
        expect(p.runnerId.length).toBeGreaterThan(0);
        expect(p.listenPort).toBeGreaterThan(0);
        expect(typeof p.capacityTotal).toBe('number');
      }
    } finally {
      await new Promise<void>((r) => recv.close(() => r()));
    }
  });

  it('enforces bearer auth on process endpoints', async () => {
    const h = await makeHarness();
    const bad = await fetch(`${h.baseUrl}/v1/processes`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(bad.status).toBe(401);
    const health = await fetch(`${h.baseUrl}/healthz`);
    expect(health.status).toBe(200);
  });
});

void http;
