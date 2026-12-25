import { useCallback, useMemo, useRef, useState } from 'react';
import type { ApiResponse, BearerKey } from '@/types';
import type { CopyTokenOption } from '@/types/copyToken';
import { apiGet, apiPost } from '@/utils/fetchInterceptor';
import { useAuth } from '@/contexts/AuthContext';

export type SpaceTokenScope =
  | { mode: 'server'; serverName: string }
  | { mode: 'all'; label: string };

const isTokenUsable = (
  key: BearerKey,
  scope: SpaceTokenScope,
  username?: string,
  now = Date.now(),
): boolean => {
  if (key.kind !== 'user' || key.enabled !== true || key.hasCopyablePlaintext !== true) {
    return false;
  }
  if (username && key.owner !== username) return false;
  if (key.expiresAt) {
    const expiresMs = Date.parse(key.expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= now) return false;
  }
  if (key.accessType === 'all') return true;
  if (scope.mode === 'server' && key.accessType === 'servers') {
    return (key.allowedServers ?? []).includes(scope.serverName);
  }
  return false;
};

export const useSpaceCopyTokens = (scope: SpaceTokenScope) => {
  const { auth } = useAuth();
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const rawKeysRef = useRef<BearerKey[]>([]);
  const plaintextCacheRef = useRef<Map<string, string>>(new Map());
  const loadPromiseRef = useRef<Promise<BearerKey[]> | null>(null);
  const [options, setOptions] = useState<CopyTokenOption[]>([]);

  const toOptions = useCallback(
    (keys: BearerKey[]): CopyTokenOption[] =>
      keys
        .filter((key) => isTokenUsable(key, scopeRef.current, auth.user?.username))
        .map((key) => ({
          id: key.id,
          name: key.name,
          kind: 'user',
          maskedPrefix: key.token || '',
          scopeLabel:
            scopeRef.current.mode === 'all'
              ? '全部端点通用'
              : key.accessType === 'all'
                ? '全部服务器可用'
                : '当前端点可用',
          scopeLevel: 'all' as const,
          expiryLabel: key.expiresAt ? `有效期至 ${new Date(key.expiresAt).toLocaleDateString()}` : '永不过期',
        })),
    [auth.user?.username],
  );

  const loadTokens = useCallback(async (): Promise<CopyTokenOption[]> => {
    if (!loadPromiseRef.current) {
      loadPromiseRef.current = apiGet<ApiResponse<BearerKey[]>>('/auth/keys')
        .then((res) => {
          if (!res.success || !Array.isArray(res.data)) {
            throw new Error(res.message || 'Failed to load keys');
          }
          rawKeysRef.current = res.data;
          setOptions(toOptions(res.data));
          return res.data;
        })
        .finally(() => {
          loadPromiseRef.current = null;
        });
    }
    await loadPromiseRef.current;
    return toOptions(rawKeysRef.current);
  }, [toOptions]);

  const resolveToken = useCallback(async (tokenId: string): Promise<string> => {
    const cached = plaintextCacheRef.current.get(tokenId);
    if (cached) return cached;
    const res = await apiPost<ApiResponse<{ id: string; token: string }>>(
      `/auth/keys/${encodeURIComponent(tokenId)}/reveal`,
      {},
    );
    if (!res.success || !res.data?.token) {
      throw new Error(res.message || '获取 key 明文失败');
    }
    plaintextCacheRef.current.set(tokenId, res.data.token);
    return res.data.token;
  }, []);

  const createTokenKey = useCallback(async (): Promise<BearerKey> => {
    const current = scopeRef.current;
    const baseLabel = current.mode === 'server' ? current.serverName : current.label;
    const baseName = `mcp-${baseLabel}`.slice(0, 80);
    const existingNames = new Set(rawKeysRef.current.map((k) => k.name));
    let name = baseName;
    let seq = 2;
    while (existingNames.has(name)) {
      name = `${baseName}-${seq++}`.slice(0, 100);
    }
    const payload: Record<string, unknown> = {
      name,
      kind: 'user',
      accessType: current.mode === 'server' ? 'servers' : 'all',
      ...(current.mode === 'server' ? { allowedServers: [current.serverName] } : {}),
    };
    if (auth.user?.isAdmin && auth.user.username) {
      payload.owner = auth.user.username;
    }
    const res = await apiPost<ApiResponse<BearerKey>>('/auth/keys', payload);
    if (!res.success || !res.data?.token) {
      throw new Error(res.message || '自动创建 key 失败');
    }
    const created: BearerKey = { ...res.data, hasCopyablePlaintext: true };
    plaintextCacheRef.current.set(created.id, created.token);
    refreshOptions([...rawKeysRef.current, created]);
    return created;
  }, [auth.user?.isAdmin, auth.user?.username]);

  const refreshOptions = useCallback(
    (keys: BearerKey[]) => {
      rawKeysRef.current = keys;
      setOptions(toOptions(keys));
      const validIds = new Set(keys.map((k) => k.id));
      for (const cachedId of Array.from(plaintextCacheRef.current.keys())) {
        if (!validIds.has(cachedId)) plaintextCacheRef.current.delete(cachedId);
      }
    },
    [toOptions],
  );

  return useMemo(
    () => ({ tokens: options, loadTokens, resolveToken, createTokenKey }),
    [createTokenKey, loadTokens, options, resolveToken],
  );
};
