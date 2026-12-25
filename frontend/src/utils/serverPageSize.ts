export const SERVERS_PER_PAGE_KEY = 'onehub_servers_per_page';
export const DEFAULT_SERVERS_PER_PAGE = 20;
export const SERVER_PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

export const normalizeServerPageSize = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return (SERVER_PAGE_SIZE_OPTIONS as readonly number[]).includes(n)
    ? n
    : DEFAULT_SERVERS_PER_PAGE;
};

export const readInitialServersPerPage = (
  storage?: Pick<Storage, 'getItem'> | null,
): number => {
  if (typeof window === 'undefined' && !storage) return DEFAULT_SERVERS_PER_PAGE;
  try {
    const target = storage ?? window.localStorage;
    const saved = target.getItem(SERVERS_PER_PAGE_KEY);
    return saved === null ? DEFAULT_SERVERS_PER_PAGE : normalizeServerPageSize(saved);
  } catch {
    return DEFAULT_SERVERS_PER_PAGE;
  }
};
