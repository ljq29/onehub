import { randomUUID } from 'node:crypto';
import { getGroupDao, getUserConfigDao, getServerDao } from '../dao/index.js';
import { slugifyPersonalGroupSlug, buildInternalGroupName, isValidPersonalGroupSlug, PERSONAL_GROUP_DEFAULT_SLUG } from '../utils/personalGroupSlug.js';
import { getDataService } from './services.js';
import { getServersInfo } from './mcpService.js';
import { UserContextService } from './userContextService.js';
import type { IUser, IGroup, ServerInfo } from '../types/index.js';
type RuntimeServerSummary = Omit<ServerInfo, 'client' | 'transport'>;
import type { Request } from 'express';

export interface PersonalGroupMeta {
  title: string;
  enabled: boolean;
  slug?: string;
  updatedAt?: string;
}

export interface PersonalGroupDto {
  id: string;
  slug: string;
  title: string;
  isDefault: boolean;
  enabled: boolean;
  owner: string;
  description?: string;
  instructions?: string;
  skillsDelivery?: string;
  servers: string[];
  visibility: 'private' | 'group';
  path: string;
  endpointUrl: string;
  openapiUrl: string;
  setupPath: string;
  setupUrl: string;
  toolsCount: number;
  serverCount: number;
  onlineServerCount: number;
  updatedAt?: string;
}

export interface PersonalSpaceDto {
  username: string;
  isAdmin: boolean;
  subscriptions: string[];
  smartEnabled: boolean;
  defaultGroup: PersonalGroupDto;
  customGroups: PersonalGroupDto[];
}

export interface PersonalServerEndpointDto {
  name: string;
  displayName?: string;
  description?: string;
  version?: string;
  type?: string;
  tags: string[];
  visibility: string;
  subscribed: boolean;
  serverEnabled: boolean;
  serverStatus: string;
  toolsCount: number;
  promptsCount: number;
  resourcesCount: number;
  path: string;
  endpointUrl: string;
  openapiUrl: string;
  setupPath: string;
  setupUrl: string;
}

export interface PersonalGroupWriteInput {
  title?: string;
  slug?: string;
  description?: string;
  instructions?: string;
  serverNames?: string[];
  skillsDelivery?: string;
  enabled?: boolean;
}

const SUBSCRIPTIONS_KEY = 'personalSubscriptions';
const GROUPS_META_KEY = 'personalGroupsMeta';
const SMART_ENABLED_KEY = 'personalSmartEnabled';
const DEFAULT_SLUG = PERSONAL_GROUP_DEFAULT_SLUG;
export { slugifyPersonalGroupSlug, buildInternalGroupName } from '../utils/personalGroupSlug.js';

const getInternalGroupRow = async (
  username: string,
  meta: Record<string, PersonalGroupMeta>,
  slug: string,
): Promise<IGroup | null> => {
  const entry = Object.entries(meta).find(([, m]) => m.slug === slug);
  const dao = getGroupDao();
  if (entry) {
    const row = await dao.findById(entry[0]);
    if (row && row.owner === username) return row;
  }
  return dao.findByName(buildInternalGroupName(username, slug));
};

const readUserConfigSafe = async (username: string): Promise<Record<string, any>> =>
  ((await getUserConfigDao().get(username)) ?? {}) as Record<string, any>;

const writeUserConfigPatch = async (
  username: string,
  patch: Record<string, unknown>,
): Promise<void> => {
  const dao = getUserConfigDao();
  const current = await readUserConfigSafe(username);
  await dao.update(username, { ...current, ...patch });
};

const getMetaMap = (cfg: Record<string, any>): Record<string, PersonalGroupMeta> => {
  const raw = cfg[GROUPS_META_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as Record<string, PersonalGroupMeta>;
};

const getVisibleServerNames = async (user: IUser): Promise<Set<string>> => {
  const serverDao = getServerDao();
  const all = await serverDao.findAll();
  const filtered = user.isAdmin ? all : getDataService().filterData(all, user);
  return new Set(filtered.map((s: { name: string }) => s.name));
};

export const getPersonalSubscriptions = async (
  user: IUser,
): Promise<string[]> => {
  const cfg = await readUserConfigSafe(user.username);
  const visible = await getVisibleServerNames(user);
  const stored = cfg[SUBSCRIPTIONS_KEY];
  if (Array.isArray(stored)) {
    return [...new Set(stored.filter((n): n is string => typeof n === 'string' && visible.has(n)))];
  }
  // First-time default: subscribe all currently visible, non-disabled servers.
  const runtime = await getServersInfo(undefined, undefined, user, undefined, {
    preferIdleCatalog: true,
  });
  return runtime.map((s) => s.name).filter((n) => visible.has(n));
};

const resolveServerCounts = async (
  user: IUser,
  serverNames: string[],
): Promise<{ toolsCount: number; onlineServerCount: number }> => {
  const runtime = await getServersInfo(undefined, undefined, user, undefined, {
    preferIdleCatalog: true,
  });
  const wanted = new Set(serverNames);
  let toolsCount = 0;
  let onlineServerCount = 0;
  for (const s of runtime) {
    if (!wanted.has(s.name)) continue;
    toolsCount += Array.isArray(s.tools) ? s.tools.length : 0;
    if (s.status === 'connected' && s.enabled !== false) onlineServerCount += 1;
  }
  return { toolsCount, onlineServerCount };
};

const buildUrls = (baseUrl: string, path: string) => ({
  path,
  endpointUrl: `${baseUrl}${path}`,
  openapiUrl: `${baseUrl.replace('/mcp/', '/openapi/')}${path.replace(/^\/mcp\//, '/openapi/')}`,
  setupPath: `${path}/setup`,
  setupUrl: `${baseUrl}${path}/setup`,
});

export const resolvePublicBaseUrl = (req: Request, systemConfig?: any): string => {
  const configured =
    systemConfig?.install?.baseUrl?.trim() ||
    process.env.INSTALL_BASE_URL?.trim() ||
    process.env.BASE_URL?.trim();
  if (configured) {
    try {
      const u = new URL(configured);
      return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
    } catch {
      // fall through to request-derived origin
    }
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto || req.protocol || 'http';
  const host = req.get('host') || 'localhost:3000';
  const basePath = (systemConfig?.basePath || process.env.BASE_PATH || '').replace(/\/+$/, '');
  return `${proto}://${host}${basePath}`;
};

const rowToGroupDto = async (
  user: IUser,
  row: IGroup,
  slug: string,
  meta: PersonalGroupMeta,
  isDefault: boolean,
  baseUrl: string,
): Promise<PersonalGroupDto> => {
  const serverNames = (row.servers || []).map((entry) =>
    typeof entry === 'string' ? entry : entry.name,
  );
  const { toolsCount, onlineServerCount } = await resolveServerCounts(user, serverNames);
  const urlPath = `/mcp/group/${encodeURIComponent(user.username)}/${encodeURIComponent(slug)}`;
  const urls = buildUrls(baseUrl, urlPath);
  return {
    id: row.id,
    slug,
    title: meta.title,
    isDefault,
    enabled: meta.enabled !== false,
    owner: user.username,
    description: row.description,
    instructions: row.instructions,
    skillsDelivery: row.skillsDelivery,
    servers: serverNames,
    visibility: 'private',
    ...urls,
    toolsCount,
    serverCount: serverNames.length,
    onlineServerCount,
    updatedAt: meta.updatedAt,
  };
};

export const ensureDefaultPersonalGroup = async (
  user: IUser,
  baseUrl = '',
): Promise<{ row: IGroup; dto: PersonalGroupDto }> => {
  const username = user.username;
  const cfg = await readUserConfigSafe(username);
  const metaMap = getMetaMap(cfg);
  const internalName = buildInternalGroupName(username, DEFAULT_SLUG);
  const dao = getGroupDao();

  const subscriptions = await getPersonalSubscriptions(user);
  const visible = await getVisibleServerNames(user);
  const serverNames = subscriptions.filter((n) => visible.has(n));
  if (!Array.isArray(cfg[SUBSCRIPTIONS_KEY])) {
    await writeUserConfigPatch(username, { [SUBSCRIPTIONS_KEY]: subscriptions });
  }

  let row = await dao.findByName(internalName);
  if (!row) {
    row = await dao.create({
      name: internalName,
      description: 'Default personal aggregate synced with subscriptions',
      instructions: undefined,
      servers: serverNames,
      owner: username,
      visibility: 'private',
      sharedWithUsers: [],
      sharedWithUserGroups: [],
    } as Omit<IGroup, 'id'>);
    const cleanMeta = { ...metaMap, [row.id]: { title: '默认聚合', enabled: true, slug: DEFAULT_SLUG, updatedAt: new Date().toISOString() } };
    await writeUserConfigPatch(username, {
      [GROUPS_META_KEY]: cleanMeta,
      [SUBSCRIPTIONS_KEY]: subscriptions,
    });
    metaMap[row.id] = { title: '默认聚合', enabled: true };
  } else {
    const currentNames = (row.servers || []).map((entry) =>
      typeof entry === 'string' ? entry : entry.name,
    );
    if (JSON.stringify([...currentNames].sort()) !== JSON.stringify([...serverNames].sort())) {
      await dao.updateServers(row.id, serverNames);
      row = (await dao.findById(row.id)) || { ...row, servers: serverNames };
    }
    const existingMeta = metaMap[row.id] || { title: '默认聚合', enabled: true };
    metaMap[row.id] = existingMeta;
  }

  const meta = metaMap[row.id] || { title: '默认聚合', enabled: true };
  const fresh = (await dao.findById(row.id)) || row;
  const dto = await rowToGroupDto(user, fresh, DEFAULT_SLUG, meta, true, baseUrl || '');
  return { row: fresh, dto };
};

export const getPersonalSpace = async (
  user: IUser,
  baseUrl: string,
): Promise<PersonalSpaceDto> => {
  const { dto: defaultGroup } = await ensureDefaultPersonalGroup(user, baseUrl);
  const cfg = await readUserConfigSafe(user.username);
  const metaMap = getMetaMap(cfg);
  const dao = getGroupDao();

  const customGroups: PersonalGroupDto[] = [];
  for (const [groupId, rawMeta] of Object.entries(metaMap)) {
    if (rawMeta.slug === DEFAULT_SLUG) continue;
    const row = await dao.findById(groupId);
    if (!row || row.owner !== user.username) continue;
    if (!rawMeta.slug) continue;
    const dto = await rowToGroupDto(user, row, rawMeta.slug, rawMeta, false, baseUrl);
    customGroups.push(dto);
  }
  customGroups.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

  const subscriptions = await getPersonalSubscriptions(user);
  return {
    username: user.username,
    isAdmin: Boolean(user.isAdmin),
    subscriptions,
    smartEnabled: cfg[SMART_ENABLED_KEY] !== false,
    defaultGroup,
    customGroups,
  };
};

export const updatePersonalSubscriptions = async (
  user: IUser,
  serverNames: unknown,
  baseUrl: string,
): Promise<PersonalSpaceDto> => {
  if (!Array.isArray(serverNames) || !serverNames.every((n) => typeof n === 'string')) {
    throw new Error('serverNames must be an array of strings');
  }
  const visible = await getVisibleServerNames(user);
  const valid = [...new Set((serverNames as string[]).filter((n) => visible.has(n)))];
  await writeUserConfigPatch(user.username, { [SUBSCRIPTIONS_KEY]: valid });
  await ensureDefaultPersonalGroup(user, baseUrl);
  return getPersonalSpace(user, baseUrl);
};

export const setPersonalSmartEnabled = async (
  user: IUser,
  enabled: boolean,
  baseUrl: string,
): Promise<PersonalSpaceDto> => {
  await writeUserConfigPatch(user.username, { [SMART_ENABLED_KEY]: Boolean(enabled) });
  return getPersonalSpace(user, baseUrl);
};

const normalizeMemberServers = async (
  user: IUser,
  serverNames: unknown,
  fallback: string[] = [],
): Promise<string[]> => {
  if (!Array.isArray(serverNames)) return fallback;
  const visible = await getVisibleServerNames(user);
  const strings = (serverNames as unknown[]).filter(
    (n): n is string => typeof n === 'string',
  );
  return [...new Set(strings.filter((n) => visible.has(n)))];
};

export const createPersonalGroup = async (
  user: IUser,
  input: PersonalGroupWriteInput,
  baseUrl: string,
): Promise<PersonalGroupDto> => {
  const title = (input.title || '').trim();
  if (!title) throw new Error('title is required');
  let slug = slugifyPersonalGroupSlug(input.slug || '');
  if (!slug) slug = slugifyPersonalGroupSlug(title);
  if (!slug || slug === 'group') slug = input.slug ? slug : `group-${randomUUID().slice(0, 6)}`;
  if (!isValidPersonalGroupSlug(slug)) {
    throw new Error('slug must start with a letter or digit and use lowercase letters, digits or hyphens');
  }
  if (slug === DEFAULT_SLUG) throw new Error('slug "default" is reserved for the default aggregate');

  const metaMap = getMetaMap(await readUserConfigSafe(user.username));
  const existingSlugs = new Set(Object.values(metaMap).map((m) => m.slug));
  if (existingSlugs.has(slug)) {
    if (input.slug && slugifyPersonalGroupSlug(input.slug)) {
      throw new Error(`slug "${slug}" already exists`);
    }
    let seq = 2;
    while (existingSlugs.has(`${slug.slice(0, 58)}-${seq}`)) seq += 1;
    slug = `${slug.slice(0, 58)}-${seq}`;
  }
  const internalName = buildInternalGroupName(user.username, slug);
  const dao = getGroupDao();
  if (await dao.findByName(internalName)) {
    throw new Error(`group "${slug}" conflicts with an existing route name`);
  }

  const serverNames = await normalizeMemberServers(user, input.serverNames, []);
  const row = await dao.create({
    name: internalName,
    description: input.description || '',
    instructions: input.instructions || undefined,
    skillsDelivery: (input.skillsDelivery as IGroup['skillsDelivery']) || 'auto',
    servers: serverNames,
    owner: user.username,
    visibility: 'private',
    sharedWithUsers: [],
    sharedWithUserGroups: [],
  } as Omit<IGroup, 'id'>);

  const nextMeta: Record<string, PersonalGroupMeta> = {
    ...metaMap,
    [row.id]: { title, enabled: input.enabled !== false, slug, updatedAt: new Date().toISOString() },
  };
  await writeUserConfigPatch(user.username, { [GROUPS_META_KEY]: nextMeta });
  const updated = (await dao.findById(row.id)) || row;
  return rowToGroupDto(user, updated, slug, { title, enabled: input.enabled !== false, slug }, false, baseUrl);
};

const findPersonalGroupById = async (
  user: IUser,
  groupId: string,
): Promise<{ row: IGroup; metaMap: Record<string, PersonalGroupMeta> } | null> => {
  const metaMap = getMetaMap(await readUserConfigSafe(user.username));
  if (!metaMap[groupId]) return null;
  const row = await getGroupDao().findById(groupId);
  if (!row || row.owner !== user.username) return null;
  return { row, metaMap };
};

export const updatePersonalGroup = async (
  user: IUser,
  groupId: string,
  input: PersonalGroupWriteInput,
  baseUrl: string,
): Promise<PersonalGroupDto | null> => {
  // Default group uses its synthesized id `default:<username>` or its real row id.
  if (groupId.startsWith('default:')) groupId = groupId.slice('default:'.length) || groupId;

  const defaultBundle = await ensureDefaultPersonalGroup(user, baseUrl);
  const dao = getGroupDao();

  if (groupId === defaultBundle.row.id) {
    const metaMap = getMetaMap(await readUserConfigSafe(user.username));
    const curMeta = metaMap[groupId] || { title: '默认聚合', enabled: true };
    if (input.serverNames !== undefined) {
      const visible = await getVisibleServerNames(user);
      const valid = (await normalizeMemberServers(user, input.serverNames, [])).filter((n) =>
        visible.has(n),
      );
      await writeUserConfigPatch(user.username, { [SUBSCRIPTIONS_KEY]: valid });
      await dao.updateServers(defaultBundle.row.id, valid);
    }
    if (input.instructions !== undefined) {
      await dao.update(defaultBundle.row.id, { instructions: input.instructions });
    }
    const enabled = input.enabled !== undefined ? Boolean(input.enabled) : curMeta.enabled;
    const nextMeta = {
      ...metaMap,
      [groupId]: { ...curMeta, enabled, slug: DEFAULT_SLUG, updatedAt: new Date().toISOString() },
    };
    await writeUserConfigPatch(user.username, { [GROUPS_META_KEY]: nextMeta });
    const space = await getPersonalSpace(user, baseUrl);
    return space.defaultGroup;
  }

  const found = await findPersonalGroupById(user, groupId);
  if (!found) return null;
  const { row, metaMap } = found;
  const curMeta = metaMap[row.id];
  const title = input.title !== undefined ? input.title.trim() || curMeta.title : curMeta.title;
  const slug = input.slug !== undefined ? slugifyPersonalGroupSlug(input.slug) : (curMeta.slug || '');
  if (!isValidPersonalGroupSlug(slug)) throw new Error('Invalid slug format');
  if (slug === DEFAULT_SLUG) throw new Error('slug "default" is reserved');

  const siblings = Object.entries(metaMap).filter(([id]) => id !== row.id).map(([, m]) => m.slug);
  if (siblings.includes(slug)) throw new Error(`slug "${slug}" already exists`);

  const updates: Partial<IGroup> = {};
  if (input.instructions !== undefined) updates.instructions = input.instructions;
  if (input.description !== undefined) updates.description = input.description;
  if (input.skillsDelivery !== undefined) {
    updates.skillsDelivery = input.skillsDelivery as IGroup['skillsDelivery'];
  }
  if (input.serverNames !== undefined) {
    updates.servers = await normalizeMemberServers(user, input.serverNames, []);
  }
  const newInternalName = buildInternalGroupName(user.username, slug);
  if (row.name !== newInternalName) {
    if (await dao.findByName(newInternalName)) throw new Error('slug conflicts with another route');
    updates.name = newInternalName;
  }
  if (Object.keys(updates).length) await dao.update(row.id, updates);

  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : curMeta.enabled;
  const nextMeta: Record<string, PersonalGroupMeta> = {
    ...metaMap,
    [row.id]: { title, enabled, slug, updatedAt: new Date().toISOString() },
  };
  await writeUserConfigPatch(user.username, { [GROUPS_META_KEY]: nextMeta });
  const fresh = (await dao.findById(row.id)) || row;
  void nextMeta;
  void fresh;
  return rowToGroupDto(user, fresh, slug, { title, enabled }, false, baseUrl);
};

export const deletePersonalGroup = async (
  user: IUser,
  groupId: string,
  baseUrl: string,
): Promise<boolean> => {
  if (groupId.startsWith('default:')) return false;
  const found = await findPersonalGroupById(user, groupId);
  if (!found) return false;
  const meta = found.metaMap[groupId] as PersonalGroupMeta & { slug?: string };
  if (meta.slug === DEFAULT_SLUG || found.row.name === buildInternalGroupName(user.username, DEFAULT_SLUG)) {
    return false;
  }
  await getGroupDao().delete(groupId);
  const nextMeta = { ...found.metaMap };
  delete nextMeta[groupId];
  await writeUserConfigPatch(user.username, { [GROUPS_META_KEY]: nextMeta });
  void baseUrl;
  return true;
};

export const listPersonalServerEndpoints = async (
  user: IUser,
  baseUrl: string,
): Promise<PersonalServerEndpointDto[]> => {
  const subscriptions = new Set(await getPersonalSubscriptions(user));
  const runtime = await getServersInfo(undefined, undefined, user, undefined, {
    preferIdleCatalog: true,
  });
  return runtime.map((s) => {
    const path = `/mcp/single/${encodeURIComponent(s.name)}`;
    const openapiPath = `/openapi/single/${encodeURIComponent(s.name)}`;
    return {
      name: s.name,
      displayName: s.config?.displayName || undefined,
      description: s.config?.description || undefined,
      version: s.version || undefined,
      type: s.config?.type || (s.config?.command ? 'stdio' : 'streamable-http'),
      tags: Array.isArray(s.config?.tags) ? s.config.tags : [],
      visibility: (s as { visibility?: string }).visibility || s.config?.visibility || 'private',
      subscribed: subscriptions.has(s.name),
      serverEnabled: s.enabled !== false,
      serverStatus: s.status || 'disconnected',
      toolsCount: Array.isArray(s.tools) ? s.tools.length : 0,
      promptsCount: Array.isArray(s.prompts) ? s.prompts.length : 0,
      resourcesCount: Array.isArray(s.resources) ? s.resources.length : 0,
      path,
      endpointUrl: `${baseUrl}${path}`,
      openapiUrl: `${baseUrl}${openapiPath}`,
      setupPath: `${path}/setup`,
      setupUrl: `${baseUrl}${path}/setup`,
    } as PersonalServerEndpointDto;
  });
};

export const getPersonalSmartUrl = (baseUrl: string): string =>
  `${baseUrl}/mcp/smart/$smart`;

export interface EndpointTestResult {
  ok: boolean;
  latencyMs: number;
  toolsCount: number;
  sampleTools: string[];
  serverCount: number;
  onlineServerCount: number;
  serverStatuses: Array<{ name: string; enabled: boolean; status: string; toolsCount: number }>;
}

export const testPersonalEndpoint = async (
  user: IUser,
  body: { targetType?: string; name?: string; groupId?: string; slug?: string },
): Promise<EndpointTestResult> => {
  const started = Date.now();
  const runtime = await getServersInfo(undefined, undefined, user, undefined, {
    preferIdleCatalog: true,
  });

  let targetServers: RuntimeServerSummary[] = runtime;
  if (body.targetType === 'single' && body.name) {
    targetServers = runtime.filter((s) => s.name === body.name);
  } else if (body.targetType === 'group') {
    const space = await getPersonalSpace(user, '');
    const gid = body.groupId || '';
    const group = [space.defaultGroup, ...space.customGroups].find(
      (g) => g.id === gid || g.slug === body.slug,
    );
    const members = new Set(group?.servers || []);
    targetServers = runtime.filter((s) => members.has(s.name));
  }

  const serverStatuses = targetServers.map((s) => ({
    name: s.name,
    enabled: s.enabled !== false,
    status: String(s.status || 'disconnected'),
    toolsCount: Array.isArray(s.tools) ? s.tools.length : 0,
  }));
  const online = serverStatuses.filter((s) => s.enabled && s.status === 'connected');
  const toolSet: string[] = [];
  for (const s of online) {
    const tools = targetServers.find((t) => t.name === s.name)?.tools || [];
    for (const t of tools) {
      const tn = typeof t === 'string' ? t : t?.name;
      if (typeof tn === 'string' && !toolSet.includes(tn)) toolSet.push(tn);
    }
  }
  return {
    ok: online.length > 0,
    latencyMs: Math.max(1, Date.now() - started),
    toolsCount: toolSet.length,
    sampleTools: toolSet.slice(0, 60),
    serverCount: serverStatuses.length,
    onlineServerCount: online.length,
    serverStatuses,
  };
};

export const findPersonalGroupForRoute = async (
  ownerName: string,
  slug: string,
): Promise<{ group: IGroup; enabled: boolean } | null> => {
  // Synthesize sync of default group if needed using owner user context.
  const userRow = await findUserByUsername(ownerName);
  const metaMap = getMetaMap(await readUserConfigSafe(ownerName));
  if (slug === DEFAULT_SLUG) {
    const row = await getGroupDao().findByName(buildInternalGroupName(ownerName, DEFAULT_SLUG));
    if (row) {
      const meta = metaMap[row.id];
      return { group: row, enabled: meta?.enabled !== false };
    }
    if (userRow) {
      const ensured = await ensureDefaultPersonalGroup(userRow, '');
      return { group: ensured.row, enabled: ensured.dto.enabled };
    }
    return null;
  }
  const found = await getInternalGroupRow(ownerName, metaMap, slug);
  if (!found) return null;
  const meta = metaMap[found.id];
  return { group: found, enabled: meta ? meta.enabled !== false : true };
};

const findUserByUsername = async (username: string): Promise<IUser | null> => {
  // UserDao lives behind getUserDao; look up through config user list to avoid service cycle.
  const { getUserDao } = await import('../dao/index.js');
  const users = await getUserDao().findAll();
  return (users.find((u: IUser) => u.username === username) as IUser) || null;
};

export const checkAdminAccess = (req: Request): IUser | null => {
  const user = ((req as any).user as IUser | undefined) ||
    UserContextService.getInstance().getCurrentUser() ||
    null;
  return user && user.isAdmin ? user : null;
};
