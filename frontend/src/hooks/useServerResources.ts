import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResponse, ServerResourceSnapshot } from '@/types';
import { apiGet } from '@/utils/fetchInterceptor';
import {
  readCachedServerResources,
  writeCachedServerResources,
} from '@/utils/serverResourceCache';

const DEFAULT_REFRESH_MS = 15000;

export const useServerResources = (refreshMs = DEFAULT_REFRESH_MS, username?: string) => {
  const [resources, setResources] = useState<ServerResourceSnapshot | null>(() =>
    readCachedServerResources(username),
  );
  const inFlightRef = useRef(false);
  const usernameRef = useRef(username);
  const lastNetworkUserRef = useRef<string | undefined>(undefined);
  usernameRef.current = username;

  useEffect(() => {
    if (!username || lastNetworkUserRef.current === username) return;
    const cached = readCachedServerResources(username);
    if (cached) setResources(cached);
  }, [username]);

  const load = useCallback(async (force = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const response = await apiGet<ApiResponse<ServerResourceSnapshot>>(
        `/servers/resources${force ? '?refresh=true' : ''}`,
      );
      if (response?.success && response.data) {
        lastNetworkUserRef.current = usernameRef.current;
        setResources(response.data);
        writeCachedServerResources(usernameRef.current, response.data);
      }
    } catch {
      // Resource stats are optional; keep the last snapshot on failures.
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, refreshMs);
    return () => window.clearInterval(timer);
  }, [load, refreshMs]);

  const refresh = useCallback(() => load(true), [load]);
  return { resources, refresh };
};
