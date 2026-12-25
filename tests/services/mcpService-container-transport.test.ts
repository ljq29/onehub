import { setCachedSystemConfig } from '../../src/utils/systemConfigCache.js';
import { argumentCredentialBindings } from '../../src/utils/credentialTemplate.js';
import { registerPoolAvailabilityProvider } from '../../src/services/sandbox/sandboxConfig.js';

const mockEnsureSandbox = jest.fn();
const mockReleaseSandbox = jest.fn();
const mockRemoveSandbox = jest.fn();
const mockStartSharedAgentTransport = jest.fn();

jest.mock('../../src/services/oauthService.js', () => ({
  initializeAllOAuthClients: jest.fn(),
}));
jest.mock('../../src/services/mcpOAuthProvider.js', () => ({
  createOAuthProvider: jest.fn(async () => undefined),
}));
jest.mock('../../src/services/groupService.js', () => ({
  getServersInGroup: jest.fn(),
  getServerConfigInGroup: jest.fn(),
}));
jest.mock('../../src/services/sseService.js', () => ({
  getGroup: jest.fn(() => ''),
}));
jest.mock('../../src/services/vectorSearchService.js', () => ({
  removeServerToolEmbeddings: jest.fn(),
  saveToolsAsVectorEmbeddings: jest.fn(),
}));
jest.mock('../../src/services/services.js', () => ({
  getDataService: jest.fn(() => ({ filterData: (data: any) => data })),
}));
jest.mock('../../src/services/smartRoutingService.js', () => ({
  initSmartRoutingService: jest.fn(),
  getSmartRoutingTools: jest.fn(),
  handleSearchToolsRequest: jest.fn(),
  handleDescribeToolRequest: jest.fn(),
  isSmartRoutingGroup: jest.fn(() => false),
}));
jest.mock('../../src/services/activityLoggingService.js', () => ({
  getActivityLoggingService: jest.fn(() => ({ logToolCall: jest.fn() })),
}));
jest.mock('../../src/services/keepAliveService.js', () => ({
  setupClientKeepAlive: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/dao/index.js', () => ({
  getUserDao: jest.fn(() => ({
    findByUsername: jest.fn(async (username: string) => ({ username, isAdmin: username === 'admin' })),
  })),
  getServerDao: jest.fn(() => ({ findAll: jest.fn(async () => []), findById: jest.fn(async () => null) })),
  getSystemConfigDao: jest.fn(() => ({ get: jest.fn(async () => ({})) })),
  getBuiltinPromptDao: jest.fn(() => ({ findEnabled: jest.fn(async () => []) })),
  getBuiltinResourceDao: jest.fn(() => ({ findEnabled: jest.fn(async () => []) })),
}));
jest.mock('../../src/services/sandbox/sandboxManager.js', () => ({
  ensureSandbox: (...args: any[]) => mockEnsureSandbox(...args),
  releaseSandbox: (...args: any[]) => mockReleaseSandbox(...args),
  removeSandbox: (...args: any[]) => mockRemoveSandbox(...args),
  cleanupOrphanSandboxes: jest.fn(async () => 0),
}));

const mockAgentClose = jest.fn();
const agentTransportsCreated: any[] = [];

jest.mock('../../src/services/sandbox/agentStdioTransport.js', () => ({
  AgentStdioTransport: class MockAgentStdioTransport {
    options: any;
    close: jest.Mock;
    constructor(options: any) {
      this.options = options;
      this.close = mockAgentClose.mockImplementation(async () => undefined) as any;
      // Fresh close spy per instance to assert per-transport close count
      this.close = jest.fn().mockResolvedValue(undefined);
      agentTransportsCreated.push(this);
    }
  },
}));

jest.mock('../../src/services/sandbox/sharedPool.js', () => ({
  startSharedAgentTransport: (...args: any[]) => mockStartSharedAgentTransport(...args),
}));

const mockStdioClose = jest.fn();
const mockStdioCtor = jest.fn();

jest.mock('@modelcontextprotocol/client/stdio', () => ({
  StdioClientTransport: class MockStdioClientTransport {
    options: unknown;
    close = mockStdioClose;
    constructor(options: unknown) {
      this.options = options;
      mockStdioCtor(options);
    }
  },
}));

import { createTransportFromConfig } from '../../src/services/mcpService.js';
import type { ServerConfig } from '../../src/types/index.js';

describe('createTransportFromConfig unified runtime modes', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv, MCP_SANDBOX_ENABLED: 'true', JWT_SECRET: 'test-hub-jwt-secret' };
    setCachedSystemConfig({ stdioRuntime: { enabled: true, defaultMode: 'general', fallbackToLocalOnPoolOffline: true } } as any);
    registerPoolAvailabilityProvider(null);
    jest.clearAllMocks();
    agentTransportsCreated.length = 0;
    mockEnsureSandbox.mockResolvedValue({
      url: 'http://onehub-dind:32800',
      baseUrl: 'http://onehub-dind:32800',
      token: 'agent-tok',
      containerId: 'cid-1',
      containerName: 'onehub-general-fetch-abc',
      profile: 'general',
      useAgent: true,
    });
    mockReleaseSandbox.mockResolvedValue(undefined);
    mockAgentClose.mockResolvedValue(undefined);
  });

  afterEach(() => {
    registerPoolAvailabilityProvider(null);
    setCachedSystemConfig(null);
  });

  afterAll(() => {
    process.env = originalEnv;
    setCachedSystemConfig(null);
  });

  it('uses unified AgentStdioTransport for general sandbox and releases lease on close', async () => {
    const conf: ServerConfig = {
      type: 'stdio',
      command: 'node',
      args: ['server.js'],
      env: { NORMAL_ENV: 'yes' },
      sandbox: { profile: 'general' },
    };
    const transport: any = await createTransportFromConfig('fetch', conf);
    expect(mockEnsureSandbox).toHaveBeenCalledTimes(1);
    expect(agentTransportsCreated).toHaveLength(1);
    const created = agentTransportsCreated[0];
    expect(created.options.baseUrl).toBe('http://onehub-dind:32800');
    expect(created.options.spawnRequest.uidClass).toBe('shared');
    expect(created.options.spawnRequest.env.NORMAL_ENV).toBe('yes');
    expect(created.options.spawnRequest.env.JWT_SECRET).toBeUndefined();

    // Lease release is triggered via onClosed hook (covers both close() and remote exit)
    created.options.onClosed?.();
    expect(mockReleaseSandbox).toHaveBeenCalledWith('cid-1');
    expect(mockRemoveSandbox).not.toHaveBeenCalled();
  });

  it('runs credentialTemplate servers inside a single agent container with personal UID class', async () => {
    const conf: ServerConfig = {
      type: 'stdio',
      command: 'npx',
      args: ['pkg', '--key={{args.apiKey}}'],
      env: { API_KEY: 'bound-user-secret' },
      credentialTemplate: [
        { target: 'env', name: 'API_KEY', env: 'API_KEY' } as any,
        { target: 'args', name: 'apiKey' } as any,
      ],
      sandbox: { profile: 'sandbox' },
    };
    argumentCredentialBindings.set(conf, { apiKey: 'bound-user-secret' });
    await createTransportFromConfig('gh', conf, 'alice');
    expect(mockEnsureSandbox).toHaveBeenCalledTimes(1);
    const created = agentTransportsCreated[0];
    expect(created.options.spawnRequest.uidClass).toBe('personal');
    expect(typeof created.options.spawnRequest.principalHash).toBe('string');
    expect(created.options.spawnRequest.principalHash).not.toContain('alice');
    expect(created.options.spawnRequest.env.API_KEY).toBe('bound-user-secret');
    expect(created.options.isPersonal).toBe(true);
    expect(created.options.spawnRequest.args).toContain('--key=bound-user-secret');
  });

  it('supports perSessionClient on general sandbox via agent', async () => {
    const conf: ServerConfig = {
      type: 'stdio',
      command: 'node',
      args: ['server.js'],
      sandbox: { profile: 'general' },
      perSessionClient: true,
    };
    await createTransportFromConfig('fetch', conf);
    expect(mockEnsureSandbox).toHaveBeenCalledTimes(1);
    expect(mockStdioCtor).not.toHaveBeenCalled();
  });

  it('still falls back to local stdio for staging/proxy/owner-grant configs', async () => {
    for (const extra of [
      { staging: { adapter: 'ssh' } },
      { proxy: { command: 'proxychains4' } },
      { requiresStdioOwnerGrant: true, owner: 'admin' },
    ]) {
      mockEnsureSandbox.mockClear();
      mockStdioCtor.mockClear();
      const conf: ServerConfig = {
        type: 'stdio',
        command: 'node',
        args: ['server.js'],
        sandbox: { profile: 'sandbox' },
        ...extra,
      } as ServerConfig;
      await createTransportFromConfig('fetch', conf);
      expect(mockEnsureSandbox).not.toHaveBeenCalled();
      expect(mockStdioCtor).toHaveBeenCalledTimes(1);
    }
  });

  it('routes shared mode through Pool scheduler without per-server container creation', async () => {
    process.env.MCP_GENERAL_SANDBOX = 'true';
    registerPoolAvailabilityProvider(() => true);
    const fakePoolTransport = { close: jest.fn() };
    mockStartSharedAgentTransport.mockResolvedValue({ transport: fakePoolTransport, runnerId: 'pool-1' });

    const conf: ServerConfig = {
      type: 'stdio',
      command: 'node',
      args: ['srv.js'],
      sandbox: { profile: 'shared' },
    };
    const t = await createTransportFromConfig('fetch', conf);
    expect(t).toBe(fakePoolTransport);
    expect(mockStartSharedAgentTransport).toHaveBeenCalledTimes(1);
    expect(mockEnsureSandbox).not.toHaveBeenCalled();
  });

  it('throws instead of falling back locally when pool offline and fallback disabled', async () => {
    process.env.MCP_GENERAL_SANDBOX = 'true';
    registerPoolAvailabilityProvider(() => false);
    setCachedSystemConfig({
      stdioRuntime: { enabled: true, defaultMode: 'general', fallbackToLocalOnPoolOffline: false },
    } as any);
    const conf: ServerConfig = {
      type: 'stdio',
      command: 'node',
      args: ['srv.js'],
      sandbox: { profile: 'shared' },
    };
    await expect(createTransportFromConfig('fetch', conf)).rejects.toThrow(/Shared pool is offline/i);
    expect(mockStdioCtor).not.toHaveBeenCalled();
  });
});
