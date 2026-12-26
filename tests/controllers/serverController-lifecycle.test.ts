import type { Request, Response } from 'express';

const controllerServerDao = {
  findById: jest.fn(async (name: string) =>
    name === 'erp' ? { name: 'erp', owner: 'admin', command: 'npx', args: ['foo'] } : undefined,
  ),
  findAll: jest.fn(async () => []),
};

jest.mock('../../src/dao/DaoFactory.js', () => ({
  getServerDao: jest.fn(() => controllerServerDao),
  getBearerKeyDao: jest.fn(),
  getGroupDao: jest.fn(() => ({ findByName: jest.fn(async () => undefined) })),
  getOAuthClientDao: jest.fn(),
  getOAuthTokenDao: jest.fn(),
  getSystemConfigDao: jest.fn(() => ({ get: jest.fn(async () => ({})) })),
  getUserConfigDao: jest.fn(),
  getUserDao: jest.fn(),
}));
jest.mock('../../src/dao/SystemConfigDao.js', () => ({
  migrateLegacySmartRoutingConfig: jest.fn(),
}));
jest.mock('../../src/dao/index.js', () => ({
  getGroupDao: jest.fn(() => ({ findByName: jest.fn(async () => undefined), findById: jest.fn(async () => undefined) })),
  getServerDao: jest.fn(() => controllerServerDao),
  getSystemConfigDao: jest.fn(() => ({ get: jest.fn(async () => ({})) })),
  getBuiltinPromptDao: jest.fn(() => ({ findEnabled: jest.fn(async () => []), findByName: jest.fn(async () => undefined) })),
  getBuiltinResourceDao: jest.fn(() => ({ findEnabled: jest.fn(async () => []) })),
  getUserDao: jest.fn(() => ({ findByUsername: jest.fn(async () => undefined) })),
}));

jest.mock('../../src/services/mcpService.js', () => ({
  getServersInfo: jest.fn(),
  getServerToolsForPrincipal: jest.fn(),
  addServer: jest.fn(),
  addOrUpdateServer: jest.fn(),
  removeServer: jest.fn(),
  closeServer: jest.fn(),
  getServerByName: jest.fn(),
  notifyToolChanged: jest.fn(),
  broadcastToolListChanged: jest.fn(),
  broadcastPromptListChanged: jest.fn(),
  broadcastResourceListChanged: jest.fn(),
  syncToolEmbedding: jest.fn(),
  toggleServerStatus: jest.fn(),
  reconnectServer: jest.fn(),
  waitForServerConnect: jest.fn(),
  reinstallServer: jest.fn(),
  updateServerInfoVisibility: jest.fn(),
  updateServerInfoMetadata: jest.fn(),
  syncServerMetadataEmbedding: jest.fn(),
}));
jest.mock('../../src/services/auditService.js', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('../../src/services/upstreamOAuthDisconnectService.js', () => ({ disconnectUpstreamOAuth: jest.fn() }));
jest.mock('../../src/services/oauthService.js', () => ({ initializeAllOAuthClients: jest.fn() }));
jest.mock('../../src/services/mcpOAuthProvider.js', () => ({ createOAuthProvider: jest.fn() }));
jest.mock('../../src/config/index.js', () => ({
  __esModule: true,
  default: { oneHubName: 'test', oneHubVersion: '1.0.0', basePath: '' },
  expandEnvVars: jest.fn((v: string) => v),
  replaceEnvVars: jest.fn((v: unknown) => v),
  getNameSeparator: jest.fn(() => '-'),
}));

const mockStart = jest.fn();
const mockGet = jest.fn();

jest.mock('../../src/services/sandbox/sandboxLifecycleService.js', () => {
  class ServerLifecycleError extends Error {
    constructor(message: string, public readonly statusCode = 400) {
      super(message);
      this.name = 'ServerLifecycleError';
    }
  }
  return {
    ServerLifecycleError,
    startServerLifecycle: (...args: unknown[]) => mockStart(...args),
    getServerLifecycleOperation: (...args: unknown[]) => mockGet(...args),
    rebuildSandboxContainer: jest.fn(),
  };
});

import {
  startServerLifecycleHandler,
  getServerLifecycleOperationHandler,
  rebuildServerSandboxHandler,
  reinstallServerHandler,
} from '../../src/controllers/serverController.js';
import { ServerLifecycleError } from '../../src/services/sandbox/sandboxLifecycleService.js';

const mockRes = () => {
  const res: Partial<Response> = {
    status: jest.fn().mockReturnThis() as never,
    json: jest.fn().mockReturnThis() as never,
  };
  return res as Response;
};

const makeReq = (params: Record<string, string>, body: unknown) =>
  ({ params, body, user: { username: 'admin', isAdmin: true } }) as unknown as Request;

describe('lifecycle handlers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStart.mockResolvedValue({ id: 'op-123', status: 'running', phase: 'queued', logs: [] });
    mockGet.mockResolvedValue({ id: 'op-123', status: 'succeeded', phase: 'done', logs: [] });
  });

  it('starts a lifecycle action with 202 and returns operation id', async () => {
    const res = mockRes();
    await startServerLifecycleHandler(makeReq({ name: 'erp' }, { action: 'upgrade', targetVersion: '1.2.3' }), res);
    expect(mockStart).toHaveBeenCalledWith('erp', { action: 'upgrade', targetVersion: '1.2.3' });
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, operationId: 'op-123' }));
  });

  it('rejects invalid action and non-string targetVersion with 400', async () => {
    const r1 = mockRes();
    await startServerLifecycleHandler(makeReq({ name: 'erp' }, { action: 'explode' }), r1);
    expect(r1.status).toHaveBeenCalledWith(400);

    const r2 = mockRes();
    await startServerLifecycleHandler(makeReq({ name: 'erp' }, { action: 'upgrade', targetVersion: 123 }), r2);
    expect(r2.status).toHaveBeenCalledWith(400);
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('propagates ServerLifecycleError status codes like 409 busy', async () => {
    mockStart.mockRejectedValueOnce(new ServerLifecycleError('busy', 409));
    const res = mockRes();
    await startServerLifecycleHandler(makeReq({ name: 'erp' }, { action: 'restart' }), res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it('returns lifecycle operation details or 404 when missing', async () => {
    const ok = mockRes();
    await getServerLifecycleOperationHandler(makeReq({ name: 'erp', operationId: 'op-123' }, undefined), ok);
    expect(ok.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, operation: expect.objectContaining({ id: 'op-123' }) }));

    mockGet.mockResolvedValueOnce(undefined);
    const missing = mockRes();
    await getServerLifecycleOperationHandler(makeReq({ name: 'erp', operationId: 'nope' }, undefined), missing);
    expect(missing.status).toHaveBeenCalledWith(404);
  });

  it('reinstall and rebuild endpoints delegate to lifecycle operations asynchronously', async () => {
    const r1 = mockRes();
    await reinstallServerHandler(makeReq({ name: 'erp' }, {}), r1);
    expect(mockStart).toHaveBeenCalledWith('erp', { action: 'reinstall', refreshCache: true });
    expect(r1.status).toHaveBeenCalledWith(202);

    const r2 = mockRes();
    await rebuildServerSandboxHandler(makeReq({ name: 'erp' }, {}), r2);
    expect(mockStart).toHaveBeenCalledWith('erp', { action: 'rebuild-sandbox' });
    expect(r2.status).toHaveBeenCalledWith(202);
  });
});
