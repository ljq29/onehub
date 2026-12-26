import {
  startServerLifecycle,
  waitForServerLifecycleOperation,
  resetSandboxLifecycleServiceForTest,
} from '../../src/services/sandbox/sandboxLifecycleService.js';
import { isServerLifecycleBusy, resetLifecycleGuardsForTest } from '../../src/services/sandbox/lifecycleGuard.js';
import { getPoolRegistry } from '../../src/services/sandbox/sharedPool.js';

const mockServerRow: Record<string, unknown> = {};
const mockInfo: Record<string, unknown> = {};

const mockReconnectServer = jest.fn();
const mockDrainRuntimes = jest.fn(async () => undefined);
const mockToggleStatus = jest.fn(async () => ({ success: true }));
const mockBeginUvWindow = jest.fn();
const mockClearRefresh = jest.fn();
const mockBeginNpxClean = jest.fn();
const mockQueueOneShot = jest.fn();
const mockClearOneShot = jest.fn();

const mockEnsureSandbox = jest.fn();
const mockReleaseSandbox = jest.fn(async () => undefined);
const mockRemoveSandbox = jest.fn(async () => undefined);

const mockSupportsV2 = jest.fn();
const mockStartAgentLifecycle = jest.fn();
const mockGetAgentLifecycle = jest.fn();
const mockCommitAgentLifecycle = jest.fn();
const mockRollbackAgentLifecycle = jest.fn();
const mockClearAgentCache = jest.fn();
const mockLegacyClearNpx = jest.fn();

jest.mock('../../src/utils/systemConfigCache.js', () => ({
  getCachedSystemConfig: jest.fn(() => ({ stdioRuntime: { enabled: true } })),
}));

jest.mock('../../src/dao/index.js', () => ({
  getServerDao: jest.fn(() => ({
    findById: jest.fn(async (name: string) =>
      mockServerRow.name === name ? { ...mockServerRow } : null,
    ),
  })),
  getSystemConfigDao: jest.fn(() => ({ get: jest.fn(async () => ({})) })),
}));

jest.mock('../../src/services/mcpService.js', () => ({
  getServerByName: jest.fn(() => mockInfo),
  drainServerRuntimesAsync: (...args: any[]) => mockDrainRuntimes(...(args as any[])),
  reconnectServer: (...args: any[]) => mockReconnectServer(...args),
  waitForServerConnect: jest.fn(async () => true),
  toggleServerStatus: (...args: any[]) => mockToggleStatus(...args),
  beginLifecycleUvRefreshWindow: (...args: any[]) => mockBeginUvWindow(...args),
  clearLifecycleRefreshWindows: (...args: any[]) => mockClearRefresh(...args),
  beginNpxSelfCleanWindow: (...args: any[]) => mockBeginNpxClean(...args),
  queueOneShotPackageSpec: (...args: any[]) => mockQueueOneShot(...args),
  clearOneShotPackageSpec: (...args: any[]) => mockClearOneShot(...args),
  queueRunnerReinstall: jest.fn(),
}));

jest.mock('../../src/services/sandbox/sandboxManager.js', () => ({
  ensureSandbox: (...args: any[]) => mockEnsureSandbox(...args),
  releaseSandbox: (...args: any[]) => mockReleaseSandbox(...args),
  removeSandbox: (...args: any[]) => mockRemoveSandbox(...args),
}));

jest.mock('../../src/services/sandbox/agentLifecycleClient.js', () => ({
  agentSupportsLifecycleV2: (...args: any[]) => mockSupportsV2(...args),
  startAgentLifecycle: (...args: any[]) => mockStartAgentLifecycle(...args),
  getAgentLifecycle: (...args: any[]) => mockGetAgentLifecycle(...args),
  commitAgentLifecycle: (...args: any[]) => mockCommitAgentLifecycle(...args),
  rollbackAgentLifecycle: (...args: any[]) => mockRollbackAgentLifecycle(...args),
  clearAgentCache: (...args: any[]) => mockClearAgentCache(...args),
  legacyClearNpxOnRunner: (...args: any[]) => mockLegacyClearNpx(...args),
}));

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('sandboxLifecycleService', () => {
  beforeEach(() => {
    resetSandboxLifecycleServiceForTest();
    resetLifecycleGuardsForTest();
    jest.clearAllMocks();
    getPoolRegistry().clear();
    process.env.MCP_GENERAL_SANDBOX = 'true';
    process.env.MCP_SHARED_POOL_TOKEN = 'pool-token';

    Object.assign(mockServerRow, {
      name: 'svc',
      type: 'stdio',
      command: 'npx',
      args: ['foo@latest'],
      sandbox: { profile: 'general' },
      enabled: true,
    });
    Object.keys(mockInfo).forEach((k) => delete mockInfo[k]);
    Object.assign(mockInfo, {
      name: 'svc',
      status: 'connected',
      packageVersion: '1.0.0',
      enabled: true,
    });

    mockEnsureSandbox.mockResolvedValue({
      baseUrl: 'http://dind:32770',
      token: 'agent-token',
      containerId: 'container-keep',
      containerName: 'onehub-general-keep',
      profile: 'general',
    });
    mockSupportsV2.mockResolvedValue(false);
    mockLegacyClearNpx.mockResolvedValue(1);
    mockClearAgentCache.mockResolvedValue({ removedEntries: 1, skippedInUse: false });
    mockReconnectServer.mockImplementation(async () => {
      mockInfo.status = 'connected';
    });
    mockCommitAgentLifecycle.mockResolvedValue({});
    mockRollbackAgentLifecycle.mockResolvedValue({});
  });

  it('upgrades general sandbox on legacy agent without deleting container or volumes and cleans npx via self-clean window', async () => {
    const started = await startServerLifecycle('svc', { action: 'upgrade' });
    const done = await waitForServerLifecycleOperation(started.id, 15_000);
    expect(done?.status).toBe('succeeded');
    expect(done?.legacyFallback).toBe(true);
    expect(mockRemoveSandbox).not.toHaveBeenCalled();
    expect(mockEnsureSandbox).toHaveBeenCalledWith(
      'svc',
      expect.objectContaining({ command: 'npx' }),
      expect.any(Object),
      { acquireLease: true },
    );
    expect(mockBeginNpxClean).toHaveBeenCalledWith('svc');
    expect(mockDrainRuntimes).toHaveBeenCalledWith('svc');
    expect(mockReleaseSandbox).toHaveBeenCalledWith('container-keep');
    expect(isServerLifecycleBusy('svc')).toBe(false);
  });

  it('runs v2 prefetch + commit path when agent reports lifecycle-v1', async () => {
    mockSupportsV2.mockResolvedValue(true);
    mockStartAgentLifecycle.mockResolvedValue({
      operation: { id: 'agent-op-1', status: 'running', phase: 'prefetching', logs: [] },
      httpStatus: 202,
    });
    mockGetAgentLifecycle.mockResolvedValue({
      id: 'agent-op-1',
      status: 'awaiting-verify',
      phase: 'awaiting-verify',
      logs: ['ready'],
    });
    mockInfo.packageVersion = '2.0.0';

    const started = await startServerLifecycle('svc', { action: 'upgrade', targetVersion: '2.0.0' });
    const done = await waitForServerLifecycleOperation(started.id, 15_000);
    expect(done?.status).toBe('succeeded');
    expect(done?.currentVersion).toBe('2.0.0');
    expect(mockCommitAgentLifecycle).toHaveBeenCalledWith(
      'http://dind:32770',
      'agent-token',
      'agent-op-1',
    );
    expect(mockRollbackAgentLifecycle).not.toHaveBeenCalled();
    expect(mockRemoveSandbox).not.toHaveBeenCalled();
  });

  it('rolls back v2 operation and reconnects previous version when verification fails', async () => {
    mockSupportsV2.mockResolvedValue(true);
    mockStartAgentLifecycle.mockResolvedValue({
      operation: { id: 'agent-op-2', status: 'running', phase: 'prefetching', logs: [] },
      httpStatus: 202,
    });
    mockGetAgentLifecycle.mockResolvedValue({
      id: 'agent-op-2',
      status: 'awaiting-verify',
      phase: 'awaiting-verify',
      logs: [],
    });
    let calls = 0;
    mockReconnectServer.mockImplementation(async () => {
      calls += 1;
      mockInfo.status = calls === 1 ? 'disconnected' : 'connected';
      mockInfo.error = calls === 1 ? 'new version crashed' : null;
    });
    mockInfo.packageVersion = '1.0.0';

    const started = await startServerLifecycle('svc', { action: 'upgrade' });
    const done = await waitForServerLifecycleOperation(started.id, 15_000);
    expect(done?.status).toBe('rolled-back');
    expect(mockRollbackAgentLifecycle).toHaveBeenCalledWith(
      'http://dind:32770',
      'agent-token',
      'agent-op-2',
      'new version crashed',
    );
    expect(mockCommitAgentLifecycle).not.toHaveBeenCalled();
    expect(mockRemoveSandbox).not.toHaveBeenCalled();
    expect(isServerLifecycleBusy('svc')).toBe(false);
  });

  it('clears npx cache on healthy non-draining pool runners only and keeps pool containers', async () => {
    Object.assign(mockServerRow, { sandbox: { profile: 'shared' } });
    const registry = getPoolRegistry();
    registry.register({
      runnerId: 'healthy-r',
      baseUrl: 'http://10.0.0.11:8000',
      healthy: true,
      draining: false,
      activeProcesses: 0,
      activePersonalProcesses: 0,
      capacityTotal: 20,
      listenPort: 8000,
    });
    registry.register({
      runnerId: 'draining-r',
      baseUrl: 'http://10.0.0.12:8000',
      healthy: true,
      draining: true,
      activeProcesses: 0,
      activePersonalProcesses: 0,
      capacityTotal: 20,
      listenPort: 8000,
    });
    mockSupportsV2.mockResolvedValue(true);

    const started = await startServerLifecycle('svc', { action: 'upgrade' });
    const done = await waitForServerLifecycleOperation(started.id, 15_000);
    expect(done?.status).toBe('succeeded');
    expect(mockClearAgentCache).toHaveBeenCalledTimes(1);
    expect(mockClearAgentCache).toHaveBeenCalledWith(
      'http://10.0.0.11:8000',
      'pool-token',
      expect.objectContaining({ command: 'npx', serverName: 'svc' }),
    );
    expect(mockRemoveSandbox).not.toHaveBeenCalled();
  });

  it('resume clears agent-level pause on inner v2 agent before enabling and verifying connection', async () => {
    mockSupportsV2.mockResolvedValue(true);
    mockStartAgentLifecycle.mockResolvedValue({
      operation: { id: 'resume-1', status: 'succeeded', phase: 'done', logs: [] },
      httpStatus: 200,
    });
    mockToggleStatus.mockImplementation(async (_name: string, enabled: boolean) => {
      mockInfo.enabled = enabled;
      mockInfo.status = enabled ? 'connected' : 'disconnected';
      return { success: true };
    });

    const started = await startServerLifecycle('svc', { action: 'resume' });
    const done = await waitForServerLifecycleOperation(started.id, 15_000);
    expect(done?.status).toBe('succeeded');
    expect(mockStartAgentLifecycle).toHaveBeenCalledWith(
      'http://dind:32770',
      'agent-token',
      expect.objectContaining({ action: 'resume', serverName: 'svc' }),
    );
    expect(mockToggleStatus).toHaveBeenCalledWith('svc', true);
  });

  it('resume reports failed instead of false success when server does not connect', async () => {
    mockToggleStatus.mockImplementation(async (_name: string, enabled: boolean) => {
      mockInfo.enabled = enabled;
      mockInfo.status = 'disconnected';
      mockInfo.error = 'agent rejected spawn';
      return { success: true };
    });
    mockReconnectServer.mockImplementation(async () => {
      mockInfo.status = 'disconnected';
      mockInfo.error = 'agent rejected spawn';
    });

    const started = await startServerLifecycle('svc', { action: 'resume' });
    const done = await waitForServerLifecycleOperation(started.id, 15_000);
    expect(done?.status).toBe('failed');
  });

  it('rejects a concurrent lifecycle operation for the same server with 409', async () => {
    let releasePoll: () => void = () => undefined;
    const pollGate = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });
    mockSupportsV2.mockResolvedValue(true);
    mockStartAgentLifecycle.mockResolvedValue({
      operation: { id: 'agent-slow', status: 'running', phase: 'prefetching', logs: [] },
      httpStatus: 202,
    });
    mockGetAgentLifecycle.mockImplementation(async () => {
      await pollGate;
      return { id: 'agent-slow', status: 'awaiting-verify', phase: 'awaiting-verify', logs: [] };
    });

    const first = await startServerLifecycle('svc', { action: 'upgrade' });
    await tick();
    expect(isServerLifecycleBusy('svc')).toBe(true);
    await expect(startServerLifecycle('svc', { action: 'upgrade' })).rejects.toMatchObject({
      statusCode: 409,
    });
    releasePoll();
    await waitForServerLifecycleOperation(first.id, 10_000);
    expect(isServerLifecycleBusy('svc')).toBe(false);
  });
});
