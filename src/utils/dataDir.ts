import path from 'path';

/**
 * Base directory for writable runtime data (Skills, MCPB uploads, staging defaults).
 * Override with ONEHUB_DATA_DIR; defaults to `<cwd>/data`.
 */
export const getDataDir = (): string => {
  const configured = process.env.ONEHUB_DATA_DIR?.trim();
  return path.resolve(configured || path.join(process.cwd(), 'data'));
};
