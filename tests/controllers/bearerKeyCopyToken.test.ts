import { Request, Response } from 'express';

const mockFindAll = jest.fn();
const mockFindByOwner = jest.fn();
const mockFindById = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockFindUserByUsername = jest.fn();
const mockRecordAuditEvent = jest.fn();

jest.mock('../../src/dao/index.js', () => ({
  getBearerKeyDao: jest.fn(() => ({
    findAll: mockFindAll,
    findByOwner: mockFindByOwner,
    findById: mockFindById,
    create: mockCreate,
    update: mockUpdate,
  })),
  getGroupDao: jest.fn(() => ({ findById: jest.fn(), findByName: jest.fn() })),
  getServerDao: jest.fn(() => ({
    findAll: jest.fn().mockResolvedValue([{ id: 'srv-fetch-id', name: 'fetch' }]),
  })),
  getUserDao: jest.fn(() => ({
    findByUsername: mockFindUserByUsername,
  })),
}));

jest.mock('../../src/services/personalKeyServerScope.js', () => ({
  listVisiblePersonalKeyServers: jest.fn().mockResolvedValue([
    { id: 'srv-fetch-id', name: 'fetch' },
  ]),
  pinPersonalKeyServerId: jest.fn().mockImplementation(async (s: { id: string }) => s.id),
}));

jest.mock('../../src/services/auditService.js', () => ({
  recordAuditEvent: (...args: unknown[]) => mockRecordAuditEvent(...args),
}));

import {
  createBearerKey,
  getBearerKeys,
  revealBearerKey,
  resetBearerKey,
} from '../../src/controllers/bearerKeyController.js';
import {
  decryptBearerTokenPlaintext,
  encryptBearerTokenPlaintext,
} from '../../src/utils/bearerTokenEncryption.js';
import { hashBearerToken, toStoredToken } from '../../src/utils/bearerKeyToken.js';
import type { BearerKey } from '../../src/types/index.js';

const makeReq = (overrides: Record<string, unknown> = {}): Request =>
  ({
    body: {},
    params: {},
    query: {},
    user: { username: 'alice', isAdmin: false },
    ...overrides,
  }) as unknown as Request;

const makeRes = () => {
  const headers: Record<string, string> = {};
  const res: Record<string, jest.Mock> = {
    json: jest.fn().mockReturnThis(),
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn((k: string, v: string) => {
      headers[k] = v;
      return res;
    }),
  };
  return res as unknown as Response & { status: jest.Mock; json: jest.Mock; setHeader: jest.Mock };
};

const storedUserKey = (token: string): BearerKey => ({
  id: 'key-1',
  name: 'mcp-fetch',
  ...toStoredToken(token),
  tokenEncrypted: encryptBearerTokenPlaintext(token),
  enabled: true,
  kind: 'user',
  owner: 'alice',
  accessType: 'servers',
  allowedGroups: [],
  allowedServers: ['srv-fetch-id'],
});

describe('user-level bearer key encrypted copy and reveal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.JWT_SECRET = 'test-jwt-secret-for-bearer-copy-controller';
    mockFindUserByUsername.mockResolvedValue({ username: 'alice', password: 'pw' });
    mockCreate.mockImplementation(async (data: Partial<BearerKey>) => ({
      id: 'new-key-id',
      ...data,
      ...toStoredToken(data.token!),
      token: data.token,
    }));
    mockRecordAuditEvent.mockResolvedValue(undefined);
  });

  it('stores encrypted plaintext on user key creation and never returns ciphertext', async () => {
    const res = makeRes();
    await createBearerKey(
      makeReq({
        body: { name: 'mcp-fetch', kind: 'user', accessType: 'servers', allowedServers: ['fetch'] },
      }),
      res,
    );

    expect(res.status).toHaveBeenCalledWith(201);
    const createdArg = mockCreate.mock.calls[0][0] as BearerKey;
    expect(createdArg.tokenEncrypted).toMatch(/^enc:v1:/);
    expect(createdArg.token).toBeTruthy();
    expect(decryptBearerTokenPlaintext(createdArg.tokenEncrypted!)).toBe(createdArg.token);

    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(body.data.token).toBe(createdArg.token);
    expect(body.data.hasCopyablePlaintext).toBe(true);
    expect(body.data.tokenEncrypted).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(createdArg.tokenEncrypted!);
  });

  it('does not store encrypted copy for system keys and marks hasCopyablePlaintext false', async () => {
    const res = makeRes();
    await createBearerKey(
      makeReq({
        user: { username: 'admin', isAdmin: true },
        body: { name: 'sys', kind: 'system', accessType: 'all' },
      }),
      res,
    );
    expect(mockCreate.mock.calls[0][0].tokenEncrypted).toBeUndefined();
    expect((res.json as jest.Mock).mock.calls[0][0].data.hasCopyablePlaintext).toBe(false);
  });

  it('list returns hasCopyablePlaintext and masked token without ciphertext or hash', async () => {
    const key = storedUserKey('onehub_list_secret_token_123456');
    mockFindByOwner.mockResolvedValue([key]);
    const res = makeRes();
    await getBearerKeys(makeReq(), res);

    const body = (res.json as jest.Mock).mock.calls[0][0];
    const item = body.data[0];
    expect(item.hasCopyablePlaintext).toBe(true);
    expect(item.token).not.toBe(key.token);
    expect(item.token).toMatch(/^\.\.\.|\.{3}$/);
    expect(item.tokenEncrypted).toBeUndefined();
    expect(item.tokenHash).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('onehub_list_secret_token_123456');
  });

  it('reveal returns plaintext to the owner with no-store cache header', async () => {
    const token = 'onehub_reveal_owner_secret_123456789';
    const key = storedUserKey(token);
    mockFindById.mockResolvedValue(key);
    const res = makeRes();

    await revealBearerKey(makeReq({ params: { id: 'key-1' } }), res);

    expect(res.json).toHaveBeenCalledWith({ success: true, data: { id: 'key-1', token } });
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(mockRecordAuditEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'key.reveal', targetId: 'key-1' }),
    );
  });

  it('reveal returns plaintext for tokens encrypted with the legacy mcphub HKDF info', async () => {
    const { createCipheriv, createHash, hkdfSync, randomBytes } = await import('node:crypto');
    const token = 'mcphub_legacy_copy_secret_123456789';
    const master = createHash('sha256').update(process.env.JWT_SECRET!, 'utf8').digest();
    const keyBytes = Buffer.from(
      hkdfSync('sha256', master, Buffer.alloc(0), Buffer.from('mcphub:bearer-token-copy:v1'), 32),
    );
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', keyBytes, iv);
    cipher.setAAD(Buffer.from(JSON.stringify(['bearer-key-token', 'copy']), 'utf8'));
    const ct = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    const legacyEnvelope = `enc:v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ct.toString('base64')}`;

    const key = { ...storedUserKey(token), tokenEncrypted: legacyEnvelope };
    mockFindById.mockResolvedValue(key);
    const res = makeRes();

    await revealBearerKey(makeReq({ params: { id: 'key-1' } }), res);

    expect(res.json).toHaveBeenCalledWith({ success: true, data: { id: 'key-1', token } });
  });

  it('reveal forbids another user from reading someone else key', async () => {
    mockFindById.mockResolvedValue(storedUserKey('onehub_secret_123456789'));
    const res = makeRes();
    await revealBearerKey(
      makeReq({ params: { id: 'key-1' }, user: { username: 'bob', isAdmin: false } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].data?.token).toBeUndefined();
  });

  it('reveal allows admin to read a user key, but refuses legacy keys without copy', async () => {
    mockFindById.mockResolvedValueOnce(storedUserKey('onehub_admin_can_read_123456'));
    const adminRes = makeRes();
    await revealBearerKey(
      makeReq({ params: { id: 'key-1' }, user: { username: 'admin', isAdmin: true } }),
      adminRes,
    );
    expect(adminRes.json.mock.calls[0][0].data.token).toBe('onehub_admin_can_read_123456');

    mockFindById.mockResolvedValueOnce({
      ...storedUserKey('x'),
      tokenEncrypted: undefined,
    });
    const legacyRes = makeRes();
    await revealBearerKey(makeReq({ params: { id: 'key-1' } }), legacyRes);
    expect(legacyRes.status).toHaveBeenCalledWith(400);
  });

  it('reveal refuses to return a token if hash does not match stored hash', async () => {
    const key = {
      ...storedUserKey('onehub_original_token_123456'),
      tokenHash: hashBearerToken('different-token'),
    };
    mockFindById.mockResolvedValue(key);
    const res = makeRes();
    await revealBearerKey(makeReq({ params: { id: 'key-1' } }), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('onehub_original_token_123456');
  });

  it('reset rotates encrypted copy alongside token hash', async () => {
    const oldKey = storedUserKey('onehub_old_token_123456789');
    mockFindById.mockResolvedValue(oldKey);
    mockUpdate.mockImplementation(async (_id: string, updates: Partial<BearerKey>) => ({
      ...oldKey,
      ...updates,
      token: undefined,
    }));
    const res = makeRes();
    await resetBearerKey(makeReq({ params: { id: 'key-1' }, body: {} }), res);

    const updates = mockUpdate.mock.calls[0][1] as Partial<BearerKey>;
    expect(updates.tokenEncrypted).toBeTruthy();
    expect(updates.tokenEncrypted).not.toBe(oldKey.tokenEncrypted);
    const body = (res.json as jest.Mock).mock.calls[0][0];
    expect(decryptBearerTokenPlaintext(updates.tokenEncrypted!)).toBe(body.data.token);
    expect(body.data.tokenEncrypted).toBeUndefined();
  });
});
