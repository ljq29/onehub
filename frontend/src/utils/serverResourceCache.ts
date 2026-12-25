import type { ServerResourceSnapshot } from '@/types';

export const SERVER_RESOURCE_CACHE_KEY = 'onehub_server_resources_snapshot_v1';
export const SERVER_RESOURCE_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

interface StoredResourceCache {
  user: string;
  savedAt: number;
  snapshot: ServerResourceSnapshot;
}

const isValidSnapshot = (value: unknown): value is ServerResourceSnapshot => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ServerResourceSnapshot>;
  return Boolean(
    candidate.overview &&
      typeof candidate.overview === 'object' &&
      candidate.servers &&
      typeof candidate.servers === 'object',
  );
};

export const readCachedServerResources = (
  username: string | undefined,
  now = Date.now(),
  storage?: Pick<Storage, 'getItem'>,
): ServerResourceSnapshot | null => {
  if (!username || (!storage && typeof window === 'undefined')) return null;
  try {
    const raw = (storage ?? window.sessionStorage).getItem(SERVER_RESOURCE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredResourceCache>;
    if (
      parsed.user !== username ||
      typeof parsed.savedAt !== 'number' ||
      now - parsed.savedAt > SERVER_RESOURCE_CACHE_MAX_AGE_MS ||
      now - parsed.savedAt < -60_000 ||
      !isValidSnapshot(parsed.snapshot)
    ) {
      return null;
    }
    return parsed.snapshot;
  } catch {
    return null;
  }
};

export const writeCachedServerResources = (
  username: string | undefined,
  snapshot: ServerResourceSnapshot,
  now = Date.now(),
  storage?: Pick<Storage, 'setItem'>,
): void => {
  if (!username || (!storage && typeof window === 'undefined')) return;
  try {
    const payload: StoredResourceCache = { user: username, savedAt: now, snapshot };
    (storage ?? window.sessionStorage).setItem(SERVER_RESOURCE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Optional cache: quota or privacy mode failures never block resource display.
  }
};
