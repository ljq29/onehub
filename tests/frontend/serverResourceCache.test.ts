import {
  readCachedServerResources,
  SERVER_RESOURCE_CACHE_KEY,
  SERVER_RESOURCE_CACHE_MAX_AGE_MS,
  writeCachedServerResources,
} from '../../frontend/src/utils/serverResourceCache';
import type { ServerResourceSnapshot } from '../../frontend/src/types';

const snapshot = {
  collectedAt: '2026-12-25T00:00:00.000Z',
  overview: {
    sandbox: { count: 1, running: 1, memUsedMb: 100, memLimitMb: 1024, memPct: 10, cpuPct: 1, pids: 2 },
    local: { count: 0, memUsedMb: null, memLimitMb: null, memPct: null, cpuPct: null, pids: null },
    remote: { count: 1, online: 1, offline: 0 },
    storage: {},
  },
  servers: {
    demo: { runtime: 'sandbox', memUsedMb: 100, cpuPct: 1 },
  },
} as unknown as ServerResourceSnapshot;

const makeStorage = () => {
  let value: string | null = null;
  return {
    getItem: (key: string) => (key === SERVER_RESOURCE_CACHE_KEY ? value : null),
    setItem: (key: string, next: string) => {
      if (key === SERVER_RESOURCE_CACHE_KEY) value = next;
    },
    clear: () => {
      value = null;
    },
  };
};

describe('serverResourceCache', () => {
  it('round-trips a snapshot for the same user within the freshness window', () => {
    const storage = makeStorage();
    writeCachedServerResources('admin', snapshot, 10_000, storage);
    expect(readCachedServerResources('admin', 11_000, storage)).toEqual(snapshot);
  });

  it('never leaks cached metrics across different users', () => {
    const storage = makeStorage();
    writeCachedServerResources('alice', snapshot, 10_000, storage);
    expect(readCachedServerResources('bob', 11_000, storage)).toBeNull();
    expect(readCachedServerResources(undefined, 11_000, storage)).toBeNull();
  });

  it('rejects expired or malformed cache entries without throwing', () => {
    const storage = makeStorage();
    writeCachedServerResources('admin', snapshot, 10_000, storage);
    expect(
      readCachedServerResources('admin', 10_000 + SERVER_RESOURCE_CACHE_MAX_AGE_MS + 1, storage),
    ).toBeNull();
    storage.setItem(SERVER_RESOURCE_CACHE_KEY, '{broken');
    expect(readCachedServerResources('admin', 11_000, storage)).toBeNull();
  });
});
