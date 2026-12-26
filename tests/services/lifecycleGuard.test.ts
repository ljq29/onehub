import { SSEClientTransport } from '@modelcontextprotocol/client';
import { setupClientKeepAlive } from '../../src/services/keepAliveService.js';
import {
  createServerLifecycleGuard,
  isServerLifecycleBusy,
  updateServerLifecycleGuard,
  waitForServerLifecycleDone,
  resetLifecycleGuardsForTest,
} from '../../src/services/sandbox/lifecycleGuard.js';
import type { ServerInfo } from '../../src/types/index.js';

describe('lifecycleGuard and keepAlive shouldRetry', () => {
  afterEach(() => {
    resetLifecycleGuardsForTest();
    jest.useRealTimers();
  });

  it('tracks busy state, updates phase, releases only matching operation and wakes waiters', async () => {
    const g = createServerLifecycleGuard('svc', {
      operationId: 'op-1',
      action: 'upgrade',
      status: 'running',
      phase: 'queued',
    });
    expect(isServerLifecycleBusy('svc')).toBe(true);
    updateServerLifecycleGuard('svc', { phase: 'prefetching' });

    const waiting = waitForServerLifecycleDone('svc', 2000);
    setTimeout(g.release, 50);
    expect(await waiting).toBe(true);
    expect(isServerLifecycleBusy('svc')).toBe(false);
    g.release();
  });

  it('does not arm keepalive recovery timer when shouldRetry is false', async () => {
    const reconnect = jest.fn(async () => undefined);
    const info = {
      name: 'svc',
      status: 'disconnected',
      enabled: true,
      keepAliveIntervalId: undefined,
      recovery: undefined,
      transport: new SSEClientTransport(new URL('http://127.0.0.1:1/sse')),
    } as unknown as ServerInfo;
    await setupClientKeepAlive(info, { type: 'sse' } as never, {
      recoverStdio: true,
      reconnectServer: reconnect,
      shouldRetry: () => false,
    });
    expect(info.keepAliveIntervalId).toBeUndefined();
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('skips firing an already armed timer once shouldRetry flips to false', async () => {
    jest.useFakeTimers();
    const reconnect = jest.fn(async () => undefined);
    let allowed = true;
    const info = {
      name: 'svc',
      status: 'disconnected',
      enabled: true,
      transport: new SSEClientTransport(new URL('http://127.0.0.1:1/sse')),
    } as unknown as ServerInfo;
    await setupClientKeepAlive(info, { type: 'sse' } as never, {
      recoverStdio: true,
      reconnectServer: reconnect,
      shouldRetry: () => allowed,
    });
    expect(info.keepAliveIntervalId).toBeDefined();
    allowed = false;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(reconnect).not.toHaveBeenCalled();
  });
});
