import { randomUUID } from 'node:crypto';

// Advertised through MCP capabilities so another OneHub process can tell this
// exact instance apart from a different hub that happens to share the product
// name and version. The value is deliberately process-local: a restart creates
// a new identity, which is sufficient because its upstream connections are
// re-initialized as well.
export const ONEHUB_INSTANCE_CAPABILITY_ID = 'io.onehub/instance';
export const ONEHUB_INSTANCE_ID = randomUUID();

export const ONEHUB_INSTANCE_CAPABILITIES = {
  experimental: {
    [ONEHUB_INSTANCE_CAPABILITY_ID]: { id: ONEHUB_INSTANCE_ID },
  },
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export const getOneHubInstanceId = (capabilities: unknown): string | undefined => {
  const experimental = asRecord(asRecord(capabilities)?.experimental);
  const instance = asRecord(experimental?.[ONEHUB_INSTANCE_CAPABILITY_ID]);
  return typeof instance?.id === 'string' ? instance.id : undefined;
};

export const isThisOneHubInstance = (capabilities: unknown): boolean =>
  getOneHubInstanceId(capabilities) === ONEHUB_INSTANCE_ID;
