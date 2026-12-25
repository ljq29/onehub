const mockSandboxSettings = {
  enabled: true,
  dockerHost: 'unix:///run/dind.sock',
  image: 'sandbox:test',
  host: 'onehub-dind',
  defaultMemoryMb: 512,
  defaultCpus: 1,
  pidsLimit: 256,
  defaultEnabled: true,
  startTimeoutMs: 60000,
  maxMemoryMb: 6144,
};
const mockGetResourceStats = jest.fn();

jest.mock('../../src/services/sandbox/sandboxConfig.js', () => ({
  resolveSandboxSettings: jest.fn(() => mockSandboxSettings),
}));

jest.mock('../../src/services/sandbox/sharedPool.js', () => ({
  collectSharedPoolProcessRss: jest.fn(async () => ({})),
}));
jest.mock('../../src/services/sandbox/sandboxManager.js', () => ({
  getSandboxService: jest.fn(() => ({ getResourceStats: mockGetResourceStats })),
}));
jest.mock('../../src/services/mcpService.js', () => ({
  getLocalStdioProcesses: jest.fn(() => []),
}));

import { collectServerResources, resetServerResourceStateForTests } from '../../src/services/serverResourceService.js';

describe('collectServerResources', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerResourceStateForTests();
    mockGetResourceStats.mockResolvedValue({
      containers: [
        {
          serverName: 'alpha',
          containerName: 'onehub-sandbox-alpha',
          containerId: 'c1',
          state: 'running',
          memUsedMb: 100,
          memLimitMb: 512,
          cpuPct: 0.5,
          pids: 7,
          startedAt: '2026-12-23T15:00:00Z',
        },
        {
          serverName: 'beta',
          containerName: 'onehub-sandbox-beta',
          containerId: 'c2',
          state: 'running',
          memUsedMb: 200,
          memLimitMb: 1024,
          cpuPct: 1.25,
          pids: 9,
        },
      ],
      storage: { imageGb: 1.71, volumesMb: 780.1 },
    });
  });

  it('aggregates sandbox, local and remote overview from collected stats', async () => {
    const snapshot = await collectServerResources(
      [
        { name: 'alpha', runtime: 'sandbox', online: true },
        { name: 'beta', runtime: 'sandbox', online: true },
        { name: 'local-one', runtime: 'local', online: true },
        { name: 'remote-one', runtime: 'remote', online: false },
      ],
      { force: true },
    );

    expect(snapshot.overview.sandbox).toMatchObject({
      count: 2,
      running: 2,
      memUsedMb: 300,
      memLimitMb: 6144,
      cpuPct: 1.75,
      pids: 16,
    });
    expect(snapshot.overview.local.count).toBe(1);
    expect(snapshot.overview.remote).toEqual({ count: 1, online: 0, offline: 1 });
    expect(snapshot.overview.storage).toEqual({ imageGb: 1.71, volumesMb: 780.1 });
    expect(snapshot.servers.alpha).toMatchObject({
      runtime: 'sandbox',
      memUsedMb: 100,
      memLimitMb: 512,
      containerName: 'onehub-sandbox-alpha',
    });
    expect(snapshot.servers['remote-one']).toEqual({ runtime: 'remote' });
  });

  it('falls back to summed container limits when maxMemoryMb is unset and caches snapshots', async () => {
    mockSandboxSettings.maxMemoryMb = 0;
    const first = await collectServerResources(
      [
        { name: 'alpha', runtime: 'sandbox', online: true },
        { name: 'beta', runtime: 'sandbox', online: true },
      ],
      { force: true },
    );
    expect(first.overview.sandbox.memLimitMb).toBe(1536);
    const second = await collectServerResources(
      [{ name: 'alpha', runtime: 'sandbox', online: true }],
      {},
    );
    expect(second).toBe(first);
    expect(mockGetResourceStats).toHaveBeenCalledTimes(1);
    mockSandboxSettings.maxMemoryMb = 6144;
  });
});
