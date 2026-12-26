import { SandboxService } from '../../src/services/sandbox/sandboxManager.js';
import type { SandboxSettings } from '../../src/services/sandbox/sandboxConfig.js';
import type { DockerEngineClient } from '../../src/services/sandbox/dockerClient.js';
import type { ServerConfig } from '../../src/types/index.js';

const settings: SandboxSettings = {
  enabled: true,
  dockerHost: 'unix:///run/dind.sock',
  image: 'sandbox:test',
  host: 'onehub-dind',
  defaultMemoryMb: 512,
  defaultCpus: 1,
  pidsLimit: 256,
  defaultEnabled: false,
  startTimeoutMs: 5000,
  maxMemoryMb: 0,
  useMcpProxyFallback: true,
};

const config: ServerConfig = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', 'tool'],
  sandbox: true,
};

const createFakeClient = () => {
  const client = {
    inspectImage: jest.fn().mockResolvedValue(true),
    pullImage: jest.fn().mockResolvedValue(undefined),
    listContainers: jest.fn().mockResolvedValue([]),
    listNetworks: jest.fn().mockResolvedValue([]),
    inspectContainer: jest.fn(),
    createContainer: jest.fn().mockResolvedValue({ Id: 'container-1' }),
    startContainer: jest.fn().mockResolvedValue(undefined),
    stopContainer: jest.fn().mockResolvedValue(undefined),
    removeContainer: jest.fn().mockResolvedValue(undefined),
    inspectVolume: jest.fn().mockResolvedValue(null),
    createVolume: jest.fn().mockResolvedValue(undefined),
    removeVolume: jest.fn().mockResolvedValue(undefined),
    createNetwork: jest.fn().mockResolvedValue('network-1'),
    removeNetwork: jest.fn().mockResolvedValue(undefined),
    containerLogsTail: jest.fn().mockResolvedValue('mcp-proxy log'),
    followContainerLogs: jest.fn(() => ({ stop: jest.fn() })),
  };
  return client;
};

const runningInspect = (port = '32768') => ({
  State: { Status: 'running', Running: true },
  NetworkSettings: { Ports: { '8000/tcp': [{ HostIp: '0.0.0.0', HostPort: port }] } },
});

const makeService = (
  fake: ReturnType<typeof createFakeClient>,
  waitForReady: (host: string, port: number, timeoutMs: number) => Promise<void> = jest
    .fn()
    .mockResolvedValue(undefined),
) => new SandboxService(fake as unknown as DockerEngineClient, settings, waitForReady);

describe('SandboxService', () => {
  it('creates image, volume, network, container and returns the mcp-proxy URL', async () => {
    const fake = createFakeClient();
    fake.inspectImage.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    fake.inspectContainer.mockResolvedValue(runningInspect('32768'));
    const waitForReady = jest.fn().mockResolvedValue(undefined);
    const service = makeService(fake, waitForReady);

    const handle = await service.ensure('fetch', config, { TZ: 'UTC' });

    expect(handle).toMatchObject({
      url: 'http://onehub-dind:32768/mcp',
      containerId: 'container-1',
    });
    expect(handle.token).toHaveLength(64);
    expect(fake.pullImage).toHaveBeenCalledWith('sandbox:test');
    expect(fake.createVolume).toHaveBeenCalledWith(
      expect.stringContaining('onehub-sandbox-home-'),
      expect.objectContaining({ 'onehub.kind': 'home', 'onehub.server': 'fetch' }),
    );
    expect(fake.createNetwork).toHaveBeenCalledWith(
      expect.stringContaining('onehub-sb-'),
      expect.objectContaining({ 'onehub.kind': 'network', 'onehub.server': 'fetch' }),
    );
    expect(fake.createContainer).toHaveBeenCalledWith(
      expect.stringContaining('onehub-sandbox-'),
      expect.objectContaining({
        Image: 'sandbox:test',
        Env: expect.arrayContaining(['TZ=UTC']),
        HostConfig: expect.objectContaining({ Memory: 512 * 1024 * 1024, CapDrop: ['ALL'] }),
      }),
    );
    expect(fake.startContainer).toHaveBeenCalledWith('container-1');
    expect(waitForReady).toHaveBeenCalledWith('onehub-dind', 32768, 5000);
    expect(fake.followContainerLogs).toHaveBeenCalledWith('container-1', expect.any(Function));
  });

  it('reuses a running container whose config hash matches', async () => {
    const fake = createFakeClient();
    const service = makeService(fake);
    fake.inspectContainer.mockResolvedValue(runningInspect('32770'));
    await service.ensure('fetch', config);
    const labels = (fake.createContainer.mock.calls[0][1] as any).Labels;
    fake.listContainers.mockResolvedValue([
      { Id: 'container-1', State: 'running', Labels: labels },
    ]);
    fake.inspectContainer.mockResolvedValue(runningInspect('32770'));

    const second = await service.ensure('fetch', config);
    expect(second.url).toBe('http://onehub-dind:32770/mcp');
    expect(fake.createContainer).toHaveBeenCalledTimes(1);
    expect(fake.startContainer).toHaveBeenCalledTimes(1);
  });

  it('recreates stale containers when config changes or container is stopped', async () => {
    const fake = createFakeClient();
    fake.listNetworks.mockResolvedValue([
      {
        Id: 'n1',
        Name: 'onehub-sb-fetch',
        Labels: { 'onehub.sandbox': '1', 'onehub.server': 'fetch', 'onehub.kind': 'network' },
      },
    ]);
    const service = makeService(fake);
    fake.listContainers.mockResolvedValue([
      {
        Id: 'old-container',
        State: 'exited',
        Labels: {
          'onehub.sandbox': '1',
          'onehub.server': 'fetch',
          'onehub.kind': 'container',
          'onehub.config-hash': 'old-hash',
        },
      },
    ]);
    fake.inspectContainer.mockResolvedValue(runningInspect('32771'));

    const handle = await service.ensure('fetch', config);
    expect(fake.removeContainer).toHaveBeenCalledWith('old-container', true);
    expect(fake.removeNetwork).toHaveBeenCalled();
    expect(fake.createContainer).toHaveBeenCalled();
    expect(handle.url).toBe('http://onehub-dind:32771/mcp');
  });

  it('cleans up container and network and includes container logs when start fails', async () => {
    const fake = createFakeClient();
    fake.listNetworks.mockResolvedValue([
      {
        Id: 'n1',
        Name: 'onehub-sb-fetch',
        Labels: { 'onehub.sandbox': '1', 'onehub.server': 'fetch', 'onehub.kind': 'network' },
      },
    ]);
    fake.startContainer.mockRejectedValue(new Error('boom'));
    const service = makeService(fake);

    await expect(service.ensure('fetch', config)).rejects.toThrow(/failed: boom.*mcp-proxy log/s);
    expect(fake.removeContainer).toHaveBeenCalledWith('container-1', true);
    expect(fake.removeNetwork).toHaveBeenCalled();
  });

  it('removes managed containers and networks but keeps the home volume', async () => {
    const fake = createFakeClient();
    fake.listContainers.mockResolvedValue([
      {
        Id: 'c1',
        Labels: {
          'onehub.sandbox': '1',
          'onehub.server': 'fetch',
          'onehub.kind': 'container',
        },
      },
    ]);
    fake.listNetworks.mockResolvedValue([
      {
        Id: 'n1',
        Name: 'onehub-sb-fetch',
        Labels: { 'onehub.sandbox': '1', 'onehub.server': 'fetch', 'onehub.kind': 'network' },
      },
    ]);
    const service = makeService(fake);

    await service.remove('fetch');
    expect(fake.removeContainer).toHaveBeenCalledWith('c1', true);
    expect(fake.removeNetwork).toHaveBeenCalledWith('n1');
    expect(fake.inspectVolume).not.toHaveBeenCalled();
    expect(fake.createVolume).not.toHaveBeenCalled();
  });

  it('cleanupAll removes every managed container and network', async () => {
    const fake = createFakeClient();
    fake.listContainers.mockResolvedValue([
      { Id: 'c1', Labels: { 'onehub.sandbox': '1', 'onehub.kind': 'container' } },
      { Id: 'c2', Labels: { 'onehub.sandbox': '1', 'onehub.kind': 'container' } },
      { Id: 'other', Labels: {} },
    ]);
    fake.listNetworks.mockResolvedValue([
      { Id: 'n1', Labels: { 'onehub.sandbox': '1', 'onehub.kind': 'network' } },
      { Id: 'n2', Labels: { 'onehub.kind': 'network' } },
    ]);
    const service = makeService(fake);

    await expect(service.cleanupAll()).resolves.toBe(2);
    expect(fake.removeContainer).toHaveBeenCalledTimes(2);
    expect(fake.removeContainer).toHaveBeenCalledWith('c1', true);
    expect(fake.removeContainer).toHaveBeenCalledWith('c2', true);
    expect(fake.removeNetwork).toHaveBeenCalledWith('n1');
    expect(fake.removeNetwork).toHaveBeenCalledTimes(1);
  });

  it('creates a general container on the shared general network', async () => {
    const fake = createFakeClient();
    fake.inspectContainer.mockResolvedValue(runningInspect('32790'));
    const service = makeService(fake);
    const generalConfig: ServerConfig = { ...config, sandbox: { profile: 'general' } };

    const handle = await service.ensure('fetch', generalConfig);
    expect(handle.profile).toBe('general');
    expect(handle.containerName).toMatch(/^onehub-general-/);
    expect(fake.createNetwork).toHaveBeenCalledWith(
      'onehub-sb-general',
      expect.not.objectContaining({ 'onehub.server': 'fetch' }),
    );
    const createCfg = fake.createContainer.mock.calls[0][1] as any;
    expect(createCfg.HostConfig.ReadonlyRootfs).toBe(false);
    expect(createCfg.HostConfig.NetworkMode).toBe('onehub-sb-general');
  });

  it('reference-counts leases so one transport closing does not kill shared containers', async () => {
    const fake = createFakeClient();
    const containers: any[] = [];
    fake.listContainers.mockImplementation(async () =>
      containers.map(({ Id, State, Labels }) => ({ Id, State, Labels })),
    );
    fake.createContainer.mockImplementation(async (_name: string, cfg: any) => {
      containers.push({ Id: 'container-1', State: 'running', Labels: cfg.Labels });
      return { Id: 'container-1' };
    });
    fake.removeContainer.mockImplementation(async (id: string) => {
      const i = containers.findIndex((c) => c.Id === id);
      if (i >= 0) containers.splice(i, 1);
    });
    fake.inspectContainer.mockResolvedValue(runningInspect('32791'));
    const service = makeService(fake);

    const h1 = await service.ensure('fetch', config);
    const h2 = await service.ensure('fetch', config);
    expect(h2.containerId).toBe(h1.containerId);
    expect(fake.createContainer).toHaveBeenCalledTimes(1);
    fake.removeContainer.mockClear();

    await service.release(h1.containerId);
    expect(fake.removeContainer).not.toHaveBeenCalled();

    await service.release(h2.containerId);
    expect(fake.removeContainer).toHaveBeenCalledTimes(1);
    expect(fake.removeContainer).toHaveBeenCalledWith(h1.containerId, true);

    // A repeated release for an already-released lease is a no-op.
    await service.release(h1.containerId);
    expect(fake.removeContainer).toHaveBeenCalledTimes(1);
  });

  it('never removes a replacement container when an old lease releases late', async () => {
    const fake = createFakeClient();
    const containers: any[] = [];
    fake.listContainers.mockImplementation(async () =>
      containers.map(({ Id, State, Labels }) => ({ Id, State, Labels })),
    );
    let seq = 1;
    fake.createContainer.mockImplementation(async (_name: string, cfg: any) => {
      const id = `container-${seq++}`;
      containers.push({ Id: id, State: 'running', Labels: cfg.Labels });
      return { Id: id };
    });
    fake.removeContainer.mockImplementation(async (id: string) => {
      const i = containers.findIndex((c) => c.Id === id);
      if (i >= 0) containers.splice(i, 1);
    });
    fake.inspectContainer.mockResolvedValue(runningInspect('32792'));
    const service = makeService(fake);

    const oldHandle = await service.ensure('fetch', config);
    fake.removeContainer.mockClear();

    // Change config hash so ensure replaces the container.
    const nextHandle = await service.ensure('fetch', {
      ...config,
      sandbox: { profile: 'general' },
    });
    expect(nextHandle.containerId).not.toBe(oldHandle.containerId);

    fake.removeContainer.mockClear();
    await service.release(oldHandle.containerId);
    expect(fake.removeContainer).not.toHaveBeenCalled();

    await service.release(nextHandle.containerId);
    // General sandbox containers stay warm after the last lease is released.
    expect(fake.removeContainer).not.toHaveBeenCalled();
  });

  it('reconcileOrphans keeps matching running general containers and removes stale or unknown ones', async () => {
    const fake = createFakeClient();
    const keepCfg: ServerConfig = { ...config, sandbox: { profile: 'general' } };
    const { buildSandboxSpec, mergeLiveSandboxSettings } = await import(
      '../../src/services/sandbox/sandboxConfig.js'
    );
    const keepSpec = buildSandboxSpec('keep', keepCfg, mergeLiveSandboxSettings(settings));
    const staleSpec = buildSandboxSpec('stale', keepCfg, mergeLiveSandboxSettings(settings));
    fake.listContainers.mockResolvedValue([
      { Id: 'keep-c', State: 'running', Labels: keepSpec.createConfig.Labels },
      {
        Id: 'stale-c',
        State: 'running',
        Labels: { ...(staleSpec.createConfig.Labels as Record<string, string>), 'onehub.config-hash': 'outdated-hash' },
      },
      {
        Id: 'gone-c',
        State: 'running',
        Labels: {
          'onehub.sandbox': '1',
          'onehub.server': 'deleted-srv',
          'onehub.kind': 'container',
          'onehub.profile': 'general',
          'onehub.config-hash': 'whatever',
        },
      },
    ]);
    const service = new SandboxService(fake as unknown as DockerEngineClient, { ...settings, useMcpProxyFallback: false });
    const keepSpecAgent = buildSandboxSpec('keep', keepCfg, mergeLiveSandboxSettings({ ...settings, useMcpProxyFallback: false }));
    const staleSpecAgent = buildSandboxSpec('stale', keepCfg, mergeLiveSandboxSettings({ ...settings, useMcpProxyFallback: false }));
    (fake.listContainers.mockResolvedValue as jest.Mock)([
      { Id: 'keep-c', State: 'running', Labels: keepSpecAgent.createConfig.Labels },
      { Id: 'stale-c', State: 'running', Labels: { ...(staleSpecAgent.createConfig.Labels as Record<string, string>), 'onehub.config-hash': 'outdated-hash' } },
      { Id: 'gone-c', State: 'running', Labels: { 'onehub.sandbox': '1', 'onehub.server': 'deleted-srv', 'onehub.kind': 'container', 'onehub.profile': 'general', 'onehub.config-hash': 'whatever' } },
    ]);
    const removed = await service.reconcileOrphans([
      {
        serverName: 'keep',
        profile: 'general',
        configHash: keepSpecAgent.configHash,
        useAgent: keepSpecAgent.useAgent,
      },
      {
        serverName: 'stale',
        profile: 'general',
        configHash: staleSpecAgent.configHash,
        useAgent: staleSpecAgent.useAgent,
      },
    ]);
    expect(removed).toBe(2);
    expect(fake.removeContainer).toHaveBeenCalledTimes(2);
    expect(fake.removeContainer).not.toHaveBeenCalledWith('keep-c', true);
  });

  it('keeps the shared general network on single-server remove and purges home only when asked', async () => {
    const fake = createFakeClient();
    fake.listContainers.mockResolvedValue([
      {
        Id: 'g1',
        Labels: {
          'onehub.sandbox': '1',
          'onehub.server': 'fetch',
          'onehub.kind': 'container',
          'onehub.profile': 'general',
        },
      },
    ]);
    fake.listNetworks.mockResolvedValue([
      {
        Id: 'shared-net',
        Name: 'onehub-sb-general',
        Labels: { 'onehub.sandbox': '1', 'onehub.kind': 'network', 'onehub.scope': 'general' },
      },
      {
        Id: 'own-net',
        Name: 'onehub-sb-fetch-abc',
        Labels: { 'onehub.sandbox': '1', 'onehub.server': 'fetch', 'onehub.kind': 'network' },
      },
    ]);
    const service = makeService(fake);

    await service.remove('fetch');
    expect(fake.removeNetwork).toHaveBeenCalledWith('own-net');
    expect(fake.removeNetwork).not.toHaveBeenCalledWith('shared-net');
    expect(fake.removeVolume).not.toHaveBeenCalled();

    await service.remove('fetch', { purgeHome: true });
    expect(fake.removeVolume).toHaveBeenCalledWith(expect.stringContaining('onehub-sandbox-home-fetch-'));
  });

  it('cleanupAll clears leases and removes general containers and shared network', async () => {
    const fake = createFakeClient();
    const containers = [
      {
        Id: 'c1',
        State: 'running',
        Labels: {
          'onehub.sandbox': '1',
          'onehub.server': 'fetch',
          'onehub.kind': 'container',
          'onehub.profile': 'general',
        },
      },
    ];
    fake.listContainers.mockImplementation(async () => containers);
    fake.createContainer.mockResolvedValue({ Id: 'c1' });
    fake.inspectContainer.mockResolvedValue(runningInspect('32793'));
    fake.removeContainer.mockImplementation(async (id: string) => {
      const i = containers.findIndex((c) => c.Id === id);
      if (i >= 0) containers.splice(i, 1);
    });
    const service = makeService(fake);
    const handle = await service.ensure('fetch', { ...config, sandbox: { profile: 'general' } });
    containers.push({
      Id: handle.containerId,
      State: 'running',
      Labels: { 'onehub.sandbox': '1', 'onehub.kind': 'container' },
    });

    fake.listNetworks.mockResolvedValue([
      { Id: 'gn', Name: 'onehub-sb-general', Labels: { 'onehub.sandbox': '1', 'onehub.kind': 'network' } },
    ]);
    const count = await service.cleanupAll();
    expect(count).toBeGreaterThanOrEqual(1);
    expect(fake.removeNetwork).toHaveBeenCalledWith('gn');

    fake.removeContainer.mockClear();
    await service.release(handle.containerId);
    expect(fake.removeContainer).not.toHaveBeenCalled();
  });
  it('serializes sandbox container startup across servers so DinD sees one start at a time', async () => {
    const fake = createFakeClient();
    let active = 0;
    let maxActive = 0;
    let nextId = 0;
    let readyCount = 0;
    const readyCountsAtStart: number[] = [];

    fake.createContainer.mockImplementation(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      return { Id: `container-${++nextId}` };
    });
    fake.startContainer.mockImplementation(async () => {
      readyCountsAtStart.push(readyCount);
    });
    fake.inspectContainer.mockImplementation(async (id: string) =>
      runningInspect(id === 'container-1' ? '32768' : '32769'),
    );
    const waitForReady = jest.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      readyCount += 1;
    });
    const service = makeService(fake, waitForReady);

    await Promise.all([
      service.ensure('fetch', config),
      service.ensure('time', config),
    ]);

    expect(fake.createContainer).toHaveBeenCalledTimes(2);
    expect(fake.startContainer).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(1);
    expect(readyCountsAtStart).toEqual([0, 1]);
  });
});
