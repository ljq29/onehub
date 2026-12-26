export interface LifecycleGuardState {
  operationId: string;
  action: string;
  status: string;
  phase?: string;
}

const activeGuards = new Map<string, LifecycleGuardState>();

export const isServerLifecycleBusy = (serverName: string): boolean =>
  activeGuards.has(serverName);

export const getServerLifecycleGuard = (
  serverName: string,
): LifecycleGuardState | undefined => activeGuards.get(serverName);

export const updateServerLifecycleGuard = (
  serverName: string,
  patch: Partial<LifecycleGuardState>,
): void => {
  const current = activeGuards.get(serverName);
  if (current) activeGuards.set(serverName, { ...current, ...patch });
};

export const createServerLifecycleGuard = (
  serverName: string,
  state: LifecycleGuardState,
): { release: () => void } => {
  activeGuards.set(serverName, state);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const current = activeGuards.get(serverName);
    if (current && current.operationId !== state.operationId) return;
    activeGuards.delete(serverName);
  };
  return { release };
};

export const waitForServerLifecycleDone = async (
  serverName: string,
  timeoutMs = 90_000,
): Promise<boolean> => {
  if (!activeGuards.has(serverName)) return true;
  const deadline = Date.now() + timeoutMs;
  while (activeGuards.has(serverName) && Date.now() < deadline) {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 150);
      timer.unref?.();
    });
  }
  return !activeGuards.has(serverName);
};

export const resetLifecycleGuardsForTest = (): void => {
  activeGuards.clear();
};
