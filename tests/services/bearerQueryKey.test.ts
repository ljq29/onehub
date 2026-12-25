import { Request } from 'express';
import { hashBearerToken } from '../../src/utils/bearerKeyToken.js';
import type { BearerKey } from '../../src/types/index.js';

let enabledKeys: BearerKey[] = [];
let enableBearerAuth = true;

jest.mock('../../src/config/index.js', () => {
  const config = { basePath: '/mcp' };
  return { __esModule: true, default: config };
});

jest.mock('../../src/services/mcpService.js', () => ({
  deleteMcpServer: jest.fn(),
  getMcpServer: jest.fn(() => ({ connect: jest.fn() })),
}));

jest.mock('../../src/dao/index.js', () => ({
  getSystemConfigDao: jest.fn(() => ({
    get: jest.fn().mockImplementation(async () => ({
      routing: {
        enableGlobalRoute: true,
        enableGroupNameRoute: true,
        enableBearerAuth,
        bearerAuthKey: '',
        bearerAuthHeaderName: 'Authorization',
        jsonBodyLimit: '1mb',
      },
    })),
  })),
  getBearerKeyDao: jest.fn(() => ({
    findEnabled: jest.fn().mockImplementation(async () => enabledKeys),
  })),
  getGroupDao: jest.fn(() => ({
    findByName: jest.fn().mockResolvedValue(null),
    findById: jest.fn().mockResolvedValue(null),
  })),
  getServerDao: jest.fn(() => ({
    findById: jest.fn().mockResolvedValue(null),
    findAll: jest.fn().mockResolvedValue([]),
  })),
  getUserDao: jest.fn(() => ({
    findByUsername: jest.fn().mockImplementation(async (name: string) =>
      name === 'alice' ? { username: 'alice', password: 'pw', isAdmin: false } : null,
    ),
  })),
}));

jest.mock('../../src/services/personalKeyServerScope.js', () => ({
  listVisiblePersonalKeyServers: jest.fn().mockResolvedValue([
    { id: 'srv-fetch-id', name: 'fetch' },
  ]),
}));

jest.mock('../../src/utils/oauthBearer.js', () => ({
  resolveOAuthUserFromToken: jest.fn().mockResolvedValue(undefined),
  getVerifiedOAuthActorForUser: jest.fn(),
}));

jest.mock('../../src/services/userContextService.js', () => ({
  UserContextService: {
    getInstance: jest.fn(() => ({
      getCurrentUser: jest.fn(() => undefined),
      hasUser: jest.fn(() => false),
      setCurrentUser: jest.fn(),
      clearCurrentUser: jest.fn(),
    })),
  },
}));

import { validateBearerAuth } from '../../src/services/sseService.js';

const makeReq = (overrides: Record<string, unknown> = {}): Request =>
  ({
    headers: { host: 'localhost:3000' },
    params: { group: 'fetch' },
    query: {},
    protocol: 'http',
    originalUrl: '/mcp/fetch',
    ...overrides,
  }) as unknown as Request;

describe('validateBearerAuth with ?key= query parameter', () => {
  const userToken = 'onehub_query_test_token_0123456789';

  beforeEach(() => {
    enableBearerAuth = true;
    enabledKeys = [
      {
        id: 'user-key-1',
        name: 'fetch key',
        tokenHash: hashBearerToken(userToken),
        tokenPrefix: 'onehub_query_',
        enabled: true,
        kind: 'user',
        owner: 'alice',
        accessType: 'servers',
        allowedServers: ['srv-fetch-id'],
      } as BearerKey,
    ];
  });

  it('authenticates a valid user key from ?key= on its allowed server route', async () => {
    const result = await validateBearerAuth(
      makeReq({ query: { key: userToken }, originalUrl: `/mcp/fetch?key=${userToken}` }),
      undefined,
      { allowPersonalServerScope: true, stateless: true },
    );
    expect(result).toMatchObject({
      valid: true,
      keyId: 'user-key-1',
      kind: 'user',
      authMethod: 'bearer_key_user',
    });
  });

  it('rejects a wrong or unknown query key when bearer auth is enabled', async () => {
    const result = await validateBearerAuth(
      makeReq({ query: { key: 'onehub_wrong' }, originalUrl: '/mcp/fetch?key=onehub_wrong' }),
      undefined,
      { allowPersonalServerScope: true, stateless: true },
    );
    expect(result).toEqual({ valid: false, reason: 'invalid' });
  });

  it('rejects query key used against a server outside its scope', async () => {
    const result = await validateBearerAuth(
      makeReq({
        params: { group: 'other-server' },
        query: { key: userToken },
      }),
      undefined,
      { allowPersonalServerScope: true, stateless: true },
    );
    expect(result).toEqual({ valid: false, reason: 'invalid' });
  });

  it('prefers Authorization header over query key when both are provided', async () => {
    const result = await validateBearerAuth(
      makeReq({
        headers: { host: 'localhost:3000', authorization: `Bearer ${userToken}` },
        query: { key: 'onehub_wrong' },
      }),
      undefined,
      { allowPersonalServerScope: true, stateless: true },
    );
    expect(result).toMatchObject({ valid: true, keyId: 'user-key-1' });
  });

  it('still requires a credential on global route when bearer auth is enabled and no header', async () => {
    const result = await validateBearerAuth(
      makeReq({ params: {}, query: {} }),
      undefined,
      { stateless: true },
    );
    expect(result).toEqual({ valid: false, reason: 'missing' });
  });
});
