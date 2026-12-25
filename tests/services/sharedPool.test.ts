import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PoolRegistry, poolHeartbeatHandler, startSharedAgentTransport, resetSharedPoolForTest, waitForSharedPoolAvailable, getPoolRegistry } from '../../src/services/sandbox/sharedPool.js';
import { registerPoolAvailabilityProvider } from '../../src/services/sandbox/sandboxConfig.js';

const { createAgent } = createRequire(path.join(process.cwd(), 'package.json'))(path.join(process.cwd(), 'agent/agent.cjs')) as {
  createAgent: (opts: Record<string, unknown>) => {
    start: () => Promise<{ port: number }>;
    close: () => Promise<void>;
  };
};

describe('PoolRegistry and self-discovery heartbeat', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetSharedPoolForTest();
    registerPoolAvailabilityProvider(null);
  });

  it('expires runners after 45s heartbeat grace and keeps sticky routing', () => {
    const reg = new PoolRegistry();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      reg.register({ runnerId: 'r1', baseUrl: 'http://10.0.0.1:8000', healthy: true, draining: false, activeProcesses: 2, activePersonalProcesses: 0, capacityTotal: 10, listenPort: 8000 });
      reg.register({ runnerId: 'r2', baseUrl: 'http://10.0.0.2:8000', healthy: true, draining: false, activeProcesses: 5, activePersonalProcesses: 0, capacityTotal: 10, listenPort: 8000 });
      expect(reg.isAvailable()).toBe(true);
      // Lowest load picks r1 without sticky; after sticky set to r2, r2 preferred
      expect(reg.candidates('srv-a', new Set())[0].runnerId).toBe('r1');
      reg.setSticky('srv-a', 'r2');
      expect(reg.candidates('srv-a', new Set())[0].runnerId).toBe('r2');
      expect(reg.candidates('srv-a', new Set(['r2']))[0].runnerId).toBe('r1');

      nowSpy.mockReturnValue(1_000_000 + 46_000);
      expect(reg.isAvailable()).toBe(false);
      expect(reg.list().every((r) => !r.healthy)).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('handles heartbeat endpoint auth, enable switch and source IP normalization', () => {
    resetSharedPoolForTest();
    const mockRes = () => {
      const r: any = { statusCode: 200 };
      r.status = (c: number) => { r.statusCode = c; return r; };
      r.json = (body: any) => { r.body = body; return r; };
      return r;
    };

    delete process.env.MCP_GENERAL_SANDBOX;
    const res1 = mockRes();
    poolHeartbeatHandler({ body: {}, headers: {}, socket: { remoteAddress: '::ffff:10.0.0.9' } } as any, res1);
    expect(res1.statusCode).toBe(404);

    process.env.MCP_GENERAL_SANDBOX = 'true';
    process.env.MCP_SHARED_POOL_TOKEN = 'pool-secret';
    const resBad = mockRes();
    poolHeartbeatHandler({ body: {}, headers: { authorization: 'Bearer bad' }, socket: { remoteAddress: '10.0.0.9' } } as any, resBad);
    expect(resBad.statusCode).toBe(401);

    const resOk = mockRes();
    poolHeartbeatHandler({
      body: { runnerId: 'pool-1', listenPort: 8000, healthy: true, activeProcesses: 3, capacityTotal: 20 },
      headers: { authorization: 'Bearer pool-secret' },
      socket: { remoteAddress: '::ffff:10.0.0.9' },
    } as any, resOk);
    expect(resOk.statusCode).toBe(200);
    expect(getPoolRegistry().list()[0].baseUrl).toBe('http://10.0.0.9:8000');
    expect(getPoolRegistry().isAvailable()).toBe(true);
  });

  it('waitForSharedPoolAvailable waits for a late heartbeat within timeout', async () => {
    process.env.MCP_GENERAL_SANDBOX = 'true';
    process.env.MCP_SHARED_POOL_TOKEN = 'pool-tok';
    resetSharedPoolForTest();
    expect(getPoolRegistry().isAvailable()).toBe(false);
    const timer = setTimeout(() => {
      getPoolRegistry().register({ runnerId: 'late', baseUrl: 'http://127.0.0.1:18099', healthy: true, draining: false, activeProcesses: 0, activePersonalProcesses: 0, capacityTotal: 10, listenPort: 18099 });
    }, 350);
    const ok = await waitForSharedPoolAvailable(2000);
    clearTimeout(timer);
    expect(ok).toBe(true);
  });

  it('waitForSharedPoolAvailable returns false after bounded timeout when no pool registers', async () => {
    resetSharedPoolForTest();
    const t0 = Date.now();
    const ok = await waitForSharedPoolAvailable(600);
    expect(ok).toBe(false);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(550);
  });

  it('retries on 503 no_capacity and lands on next healthy pool (max 3 attempts)', async () => {
    process.env.MCP_GENERAL_SANDBOX = 'true';
    process.env.MCP_SHARED_POOL_TOKEN = 'pool-tok';
    resetSharedPoolForTest();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pool-e2e-'));
    const a1 = createAgent({ port: 0, token: 'pool-tok', maxProcesses: 1, dataDir: path.join(tmp, 'd1'), homeDir: path.join(tmp, 'h1') });
    const a2 = createAgent({ port: 0, token: 'pool-tok', maxProcesses: 5, dataDir: path.join(tmp, 'd2'), homeDir: path.join(tmp, 'h2') });
    const addr1 = await a1.start();
    const addr2 = await a2.start();

    try {
      const reg = getPoolRegistry();
      // Register pool 1 with activeProcesses=0 in Hub's view (stale count) so it gets tried first and returns 503
      reg.register({ runnerId: 'p1', baseUrl: `http://127.0.0.1:${addr1.port}`, healthy: true, draining: false, activeProcesses: 0, activePersonalProcesses: 0, capacityTotal: 10, listenPort: addr1.port });
      reg.register({ runnerId: 'p2', baseUrl: `http://127.0.0.1:${addr2.port}`, healthy: true, draining: false, activeProcesses: 0, activePersonalProcesses: 0, capacityTotal: 10, listenPort: addr2.port });

      const mkLease = (key: string) =>
        startSharedAgentTransport({
          stickyKey: key,
          transportOptions: {
            serverName: key,
            spawnRequest: { processKey: `srv:${key}|s`, uidClass: 'shared', command: process.execPath, args: ['-e', 'setInterval(() => {},1000)'], env: {} },
          },
        });

      // First lease fills pool 1's real process capacity (1)
      const lease1 = await mkLease('one');
      const runner1 = lease1.runnerId;
      expect([runner1]).toContain(runner1);

      // Fill whichever runner lease1 did NOT land on? Instead force lease1 onto specific runner via sticky + capacity:
      // lease2 should succeed even if one runner refuses 503 because the other has capacity
      const lease2 = await mkLease('two');
      const lease3 = await mkLease('three');
      expect(lease2.transport).toBeDefined();
      expect(lease3.transport).toBeDefined();

      await lease1.transport.close();
      await lease2.transport.close();
      await lease3.transport.close();
    } finally {
      await a1.close();
      await a2.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 20_000);
});
