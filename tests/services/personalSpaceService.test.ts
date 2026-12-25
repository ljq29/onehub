import type { IGroup, IUser } from '../../src/types/index.js';

const groupRows = new Map<string, IGroup>();
const userConfigs = new Map<string, Record<string, unknown>>();

const groupDaoMock = {
  create: jest.fn(async (entity: Omit<IGroup, 'id'>) => {
    const row = { ...entity, id: `g-${groupRows.size + 1}` } as IGroup;
    groupRows.set(row.id, row);
    return row;
  }),
  findById: jest.fn(async (id: string) => groupRows.get(id) || null),
  findByName: jest.fn(async (name: string) =>
    Array.from(groupRows.values()).find((g) => g.name === name) || null,
  ),
  update: jest.fn(async (id: string, patch: Partial<IGroup>) => {
    const row = groupRows.get(id);
    if (!row) return null;
    const next = { ...row, ...patch };
    groupRows.set(id, next);
    return next;
  }),
  updateServers: jest.fn(async (id: string, servers: IGroup['servers']) => {
    const row = groupRows.get(id);
    if (!row) return false;
    groupRows.set(id, { ...row, servers });
    return true;
  }),
  delete: jest.fn(async (id: string) => groupRows.delete(id)),
};

const userConfigDaoMock = {
  get: jest.fn(async (username: string) => ({ ...(userConfigs.get(username) || {}) })),
  update: jest.fn(async (username: string, patch: Record<string, unknown>) => {
    const next = { ...(userConfigs.get(username) || {}), ...patch };
    userConfigs.set(username, next);
    return next;
  }),
};

jest.mock('../../src/dao/index.js', () => ({
  getGroupDao: () => groupDaoMock,
  getUserConfigDao: () => userConfigDaoMock,
  getServerDao: () => ({
    findAll: async () => [
      { name: 'alpha', visibility: 'public' },
      { name: 'beta', visibility: 'private', owner: 'admin' },
      { name: 'gamma', visibility: 'public' },
    ],
  }),
}));

jest.mock('../../src/services/services.js', () => ({
  getDataService: () => ({
    filterData: (items: Array<{ visibility?: string; owner?: string; name: string }>, user: IUser) =>
      user.isAdmin
        ? items
        : items.filter((i) => i.visibility === 'public' || i.owner === user.username),
  }),
}));

jest.mock('../../src/services/mcpService.js', () => ({
  getServersInfo: jest.fn(async (_p?: number, _l?: number, user?: IUser) => {
    const all = [
      { name: 'alpha', status: 'connected', enabled: true, tools: [{ name: 't1' }, { name: 't2' }] },
      { name: 'beta', status: 'connected', enabled: true, tools: [{ name: 'b1' }] },
      { name: 'gamma', status: 'disconnected', enabled: true, tools: [{ name: 'g1' }] },
    ];
    return user && !user.isAdmin ? all.filter((s) => s.name !== 'beta') : all;
  }),
}));

import {
  updatePersonalSubscriptions,
  createPersonalGroup,
  updatePersonalGroup,
  deletePersonalGroup,
  getPersonalSpace,
  listPersonalServerEndpoints,
  getPersonalSubscriptions,
} from '../../src/services/personalSpaceService.js';

const admin: IUser = { username: 'admin', isAdmin: true } as IUser;
const alice: IUser = { username: 'alice', isAdmin: false } as IUser;

beforeEach(() => {
  groupRows.clear();
  userConfigs.clear();
  jest.clearAllMocks();
});

describe('personalSpaceService', () => {
  it('stores per-user subscriptions and syncs only the default group rows', async () => {
    const aliceSpace = await updatePersonalSubscriptions(alice, ['alpha', 'beta', 'gamma'], 'https://m.example');
    expect(aliceSpace.subscriptions.sort()).toEqual(['alpha', 'gamma']);
    expect(aliceSpace.defaultGroup.servers.sort()).toEqual(['alpha', 'gamma']);
    expect(aliceSpace.defaultGroup.endpointUrl).toBe('https://m.example/mcp/group/alice/default');

    const adminSpace = await getPersonalSpace(admin, 'https://m.example');
    expect(adminSpace.username).toBe('admin');
    expect(adminSpace.customGroups).toHaveLength(0);
    expect(groupRows.size).toBe(2); // one default group row per user, no global rows created
  });

  it('keeps custom groups isolated by owner, even against admin identity', async () => {
    const created = await createPersonalGroup(alice, { title: '前端工具', slug: 'fe-tools', serverNames: ['alpha'] }, 'https://m.example');
    expect(created.slug).toBe('fe-tools');
    expect(created.endpointUrl).toBe('https://m.example/mcp/group/alice/fe-tools');

    // Admin operating through personal-groups API cannot mutate alice's group.
    expect(await updatePersonalGroup(admin, created.id, { title: 'Hijack' }, 'https://m.example')).toBeNull();
    expect(await deletePersonalGroup(admin, created.id, '')).toBe(false);

    // Default group cannot be deleted.
    const adminDefault = await getPersonalSpace(admin, 'https://m.example');
    expect(await deletePersonalGroup(admin, adminDefault.defaultGroup.id, '')).toBe(false);

    const updated = await updatePersonalGroup(alice, created.id, { title: '前端二号', serverNames: ['gamma'] }, 'https://m.example');
    expect(updated?.title).toBe('前端二号');
    expect(updated?.servers).toEqual(['gamma']);

    expect(await deletePersonalGroup(alice, created.id, '')).toBe(true);
  });

  it('rejects duplicate slugs and supports slug fallback', async () => {
    await createPersonalGroup(alice, { title: 'A', slug: 'dup' }, 'https://m.example');
    await expect(createPersonalGroup(alice, { title: 'B', slug: 'dup' }, 'https://m.example')).rejects.toThrow(/already exists/);
    const fallback = await createPersonalGroup(alice, { title: '中文标题', serverNames: ['alpha'] }, 'https://m.example');
    expect(fallback.slug).toMatch(/^group/);
  });

  it('lists only permitted server endpoints with personal subscription flags', async () => {
    await updatePersonalSubscriptions(alice, ['alpha'], 'https://m.example');
    const items = await listPersonalServerEndpoints(alice, 'https://m.example');
    expect(items.map((i) => i.name)).toEqual(['alpha', 'gamma']);
    expect(items.find((i) => i.name === 'alpha')?.subscribed).toBe(true);
    expect(items.find((i) => i.name === 'gamma')?.subscribed).toBe(false);
    expect(items[0].endpointUrl).toBe('https://m.example/mcp/single/alpha');
    expect(await getPersonalSubscriptions(admin)).toEqual(['alpha', 'beta', 'gamma']);
  });
});
