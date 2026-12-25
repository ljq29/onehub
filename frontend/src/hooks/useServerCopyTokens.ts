import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiResponse, BearerKey, Server } from '@/types';
import type { CopyTokenOption } from '@/types/copyToken';
import { apiGet, apiPost } from '@/utils/fetchInterceptor';
import { useAuth } from '@/contexts/AuthContext';

export const isKeyUsableForServer = (
  key: BearerKey,
  server: Server,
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
  if (key.accessType === 'servers') {
    const allowed = key.allowedServers ?? [];
    return (
      allowed.includes(server.name) ||
      Boolean(server.config?.id && allowed.includes(server.config.id))
    );
  }
  return false;
};

export const useServerCopyTokens = (server: Server) => {
  const { t } = useTranslation();
  const { auth } = useAuth();
  const rawKeysRef = useRef<BearerKey[]>([]);
  const plaintextCacheRef = useRef<Map<string, string>>(new Map());
  const loadPromiseRef = useRef<Promise<BearerKey[]> | null>(null);
  const [options, setOptions] = useState<CopyTokenOption[]>([]);

  const toOptions = useCallback(
    (keys: BearerKey[]): CopyTokenOption[] =>
      keys
        .filter((key) => isKeyUsableForServer(key, server, auth.user?.username))
        .map((key) => ({
          id: key.id,
          name: key.name,
          kind: 'user',
          maskedPrefix: key.token || '',
          scopeLabel:
            key.accessType === 'all'
              ? t('serverCopy.scopeAll', { defaultValue: '全部服务器可用' })
              : t('serverCopy.scopeServerOnly', {
                  name: server.config?.displayName || server.name,
                  defaultValue: `仅服务器 ${server.config?.displayName || server.name}`,
                }),
          scopeLevel: key.accessType === 'all' ? 'all' : 'server',
          expiryLabel: key.expiresAt
            ? t('serverCopy.expiresAt', {
                date: new Date(key.expiresAt).toLocaleDateString(),
                defaultValue: `有效期至 ${new Date(key.expiresAt).toLocaleDateString()}`,
              })
            : t('serverCopy.neverExpires', { defaultValue: '永不过期' }),
        })),
    [auth.user?.username, server, t],
  );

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

  const loadTokens = useCallback(async (): Promise<CopyTokenOption[]> => {
    if (!loadPromiseRef.current) {
      loadPromiseRef.current = apiGet<ApiResponse<BearerKey[]>>('/auth/keys')
        .then((res) => {
          if (!res.success || !Array.isArray(res.data)) {
            throw new Error(res.message || 'Failed to load keys');
          }
          refreshOptions(res.data);
          return res.data;
        })
        .finally(() => {
          loadPromiseRef.current = null;
        });
    }
    await loadPromiseRef.current;
    return toOptions(rawKeysRef.current);
  }, [refreshOptions, toOptions]);

  const resolveToken = useCallback(
    async (tokenId: string): Promise<string> => {
      const cached = plaintextCacheRef.current.get(tokenId);
      if (cached) return cached;
      const res = await apiPost<ApiResponse<{ id: string; token: string }>>(
        `/auth/keys/${encodeURIComponent(tokenId)}/reveal`,
        {},
      );
      if (!res.success || !res.data?.token) {
        throw new Error(
          res.message || t('serverCopy.revealFailed', { defaultValue: '获取 key 明文失败' }),
        );
      }
      plaintextCacheRef.current.set(tokenId, res.data.token);
      return res.data.token;
    },
    [t],
  );

  const createTokenKey = useCallback(async (): Promise<BearerKey> => {
    const baseName = `mcp-${server.name}`.slice(0, 80);
    const existingNames = new Set(rawKeysRef.current.map((k) => k.name));
    let name = baseName;
    let seq = 2;
    while (existingNames.has(name)) {
      name = `${baseName}-${seq++}`.slice(0, 100);
    }
    const payload: Record<string, unknown> = {
      name,
      kind: 'user',
      accessType: 'servers',
      allowedServers: [server.name],
    };
    if (auth.user?.isAdmin && auth.user.username) {
      payload.owner = auth.user.username;
    }
    const res = await apiPost<ApiResponse<BearerKey>>('/auth/keys', payload);
    if (!res.success || !res.data?.token) {
      throw new Error(
        res.message || t('serverCopy.createKeyFailed', { defaultValue: '自动创建 key 失败' }),
      );
    }
    const created: BearerKey = { ...res.data, hasCopyablePlaintext: true };
    plaintextCacheRef.current.set(created.id, created.token);
    refreshOptions([...rawKeysRef.current, created]);
    return created;
  }, [auth.user?.isAdmin, auth.user?.username, refreshOptions, server.name, t]);

  return useMemo(
    () => ({ tokens: options, loadTokens, resolveToken, createTokenKey }),
    [createTokenKey, loadTokens, options, resolveToken],
  );
};
