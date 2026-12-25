import { Request, Response } from 'express';
import { getCachedSystemConfig, setCachedSystemConfig } from '../../src/utils/systemConfigCache.js';

const mockReconnect = jest.fn(async () => undefined);
const mockSystemConfigDao = { get: jest.fn(), update: jest.fn() };
const mockServerDao = { findAll: jest.fn(async () => []) };

jest.mock('../../src/dao/DaoFactory.js', () => ({
  getSystemConfigDao: jest.fn(() => mockSystemConfigDao),
  getServerDao: jest.fn(() => mockServerDao),
}));
jest.mock('../../src/dao/index.js', () => ({
  getServerDao: jest.fn(() => mockServerDao),
  getUserDao: jest.fn(() => ({ findAll: jest.fn(async () => []) })),
  getGroupDao: jest.fn(() => ({ findAll: jest.fn(async () => []) })),
  getBearerKeyDao: jest.fn(() => ({ findAll: jest.fn(async () => []) })),
}));
jest.mock('../../src/services/mcpService.js', () => ({
  reconnectServer: (...args: unknown[]) => mockReconnect(...args),
}));
jest.mock('../../src/services/upstreamOAuthDisconnectService.js', () => ({
  disconnectUpstreamOAuth: jest.fn(),
}));
jest.mock('../../src/services/vectorSearchService.js', () => ({
  syncAllServerToolsEmbeddings: jest.fn(),
  removeServerToolEmbeddings: jest.fn(),
}));

import { updateSystemConfig } from '../../src/controllers/serverController.js';

const callUpdate = async (body: Record<string, unknown>, isAdmin = true) => {
  const res: any = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  await updateSystemConfig(
    { body, user: { username: isAdmin ? 'admin' : 'u1', isAdmin } } as unknown as Request,
    res as Response,
  );
  return res;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('updateSystemConfig - stdioRuntime', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    setCachedSystemConfig(null);
    process.env = { ...originalEnv };
    delete process.env.MCP_GENERAL_SANDBOX;
    mockSystemConfigDao.get.mockResolvedValue({
      dashboardName: 'Existing',
      fileStaging: { enabled: true },
      stdioRuntime: { defaultMode: 'general' },
    });
    mockSystemConfigDao.update.mockImplementation(async (cfg: unknown) => cfg);
    mockServerDao.findAll.mockResolvedValue([]);
  });

  afterAll(() => {
    process.env = originalEnv;
    setCachedSystemConfig(null);
  });

  it('persists merged stdioRuntime settings and updates cache without dropping other settings', async () => {
    const res = await callUpdate({
      stdioRuntime: { defaultMode: 'general', defaultMemoryMb: 1024, fallbackToLocalOnPoolOffline: false },
    });
    expect(res.status).not.toHaveBeenCalledWith(400);
    expect(mockSystemConfigDao.update).toHaveBeenCalledTimes(1);
    const saved = mockSystemConfigDao.update.mock.calls[0][0] as any;
    expect(saved.dashboardName).toBe('Existing');
    expect(saved.fileStaging).toEqual({ enabled: true });
    expect(saved.stdioRuntime.defaultMode).toBe('general');
    expect(saved.stdioRuntime.defaultMemoryMb).toBe(1024);
    expect(saved.stdioRuntime.fallbackToLocalOnPoolOffline).toBe(false);
    expect(getCachedSystemConfig()?.stdioRuntime?.defaultMemoryMb).toBe(1024);
  });

  it('rejects invalid values and requires non-admin check', async () => {
    let res = await callUpdate({ stdioRuntime: { defaultMemoryMb: 1 } });
    expect(res.status).toHaveBeenCalledWith(400);

    res = await callUpdate({ stdioRuntime: { defaultMode: 'weird' } });
    expect(res.status).toHaveBeenCalledWith(400);

    res = await callUpdate({ stdioRuntime: { enabled: true } }, false);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockSystemConfigDao.update).not.toHaveBeenCalled();
  });

  it('blocks defaultMode "shared" when GeneralSandbox is not configured in stack, allows when configured', async () => {
    delete process.env.MCP_GENERAL_SANDBOX;
    let res = await callUpdate({ stdioRuntime: { defaultMode: 'shared' } });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(String(res.json.mock.calls[0][0].message)).toContain('MCP_GENERAL_SANDBOX');

    process.env.MCP_GENERAL_SANDBOX = 'true';
    res = await callUpdate({ stdioRuntime: { defaultMode: 'shared' } });
    expect(res.status).not.toHaveBeenCalledWith(400);
  });

  it('reconnects only follow-global, non-onDemand, non-credential servers in background', async () => {
    mockServerDao.findAll.mockResolvedValue([
      { name: 'follow', type: 'stdio', command: 'node', enabled: true },
      { name: 'explicit', type: 'stdio', command: 'node', enabled: true, sandbox: true },
      { name: 'localExplicit', type: 'stdio', command: 'node', enabled: false, sandbox: false },
      { name: 'ondemand', type: 'stdio', command: 'node', startOnDemand: true },
      { name: 'credTpl', type: 'stdio', command: 'node', credentialTemplate: [{ env: 'K', target: 'env' }] },
      { name: 'disabled', type: 'stdio', command: 'node', enabled: false },
    ] as any);

    const res = await callUpdate({ stdioRuntime: { defaultMode: 'general' } });
    expect(res.status).not.toHaveBeenCalledWith(400);
    expect(mockReconnect).not.toHaveBeenCalled(); // async scheduled after 800ms debounce
    await sleep(1300);
    expect(mockReconnect).toHaveBeenCalledTimes(1);
    expect(mockReconnect).toHaveBeenCalledWith('follow');
  }, 10_000);
});
