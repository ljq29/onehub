import type { StdioRuntimeMode, StdioRuntimeSettings } from '../../types/index.js';

export const STDIO_RUNTIME_MODES: readonly StdioRuntimeMode[] = [
  'sandbox',
  'general',
  'shared',
  'local',
];

export class StdioRuntimeSettingsError extends Error {}

export const isStdioRuntimeMode = (value: unknown): value is StdioRuntimeMode =>
  typeof value === 'string' && (STDIO_RUNTIME_MODES as readonly string[]).includes(value);

export const normalizeStdioRuntimeSettings = (
  value: unknown,
): StdioRuntimeSettings | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new StdioRuntimeSettingsError('stdioRuntime must be an object');
  }
  const raw = value as Record<string, unknown>;
  const out: StdioRuntimeSettings = {};

  const readBool = (key: keyof StdioRuntimeSettings) => {
    if (raw[key] === undefined || raw[key] === null) return;
    if (typeof raw[key] !== 'boolean') {
      throw new StdioRuntimeSettingsError(`stdioRuntime.${key} must be a boolean`);
    }
    (out as Record<string, unknown>)[key] = raw[key];
  };

  readBool('enabled');
  readBool('fallbackToLocalOnPoolOffline');

  if (raw.defaultMode !== undefined && raw.defaultMode !== null && raw.defaultMode !== '') {
    if (!isStdioRuntimeMode(raw.defaultMode)) {
      throw new StdioRuntimeSettingsError(
        'stdioRuntime.defaultMode must be one of sandbox, general, shared, local',
      );
    }
    out.defaultMode = raw.defaultMode;
  }

  if (raw.defaultImage !== undefined && raw.defaultImage !== null && raw.defaultImage !== '') {
    if (typeof raw.defaultImage !== 'string' || raw.defaultImage.trim().length > 255) {
      throw new StdioRuntimeSettingsError('stdioRuntime.defaultImage must be a string up to 255 chars');
    }
    const trimmed = raw.defaultImage.trim();
    if (trimmed) out.defaultImage = trimmed;
  }

  const readInt = (key: keyof StdioRuntimeSettings, min: number, max: number) => {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') return;
    const v = raw[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      throw new StdioRuntimeSettingsError(`stdioRuntime.${key} must be an integer between ${min} and ${max}`);
    }
    (out as Record<string, unknown>)[key] = v;
  };

  readInt('defaultMemoryMb', 32, 65536);
  readInt('pidsLimit', 16, 65536);
  readInt('startTimeoutMs', 1000, 600000);
  readInt('maxMemoryMb', 0, 1048576);

  if (raw.defaultCpus !== undefined && raw.defaultCpus !== null && raw.defaultCpus !== '') {
    const v = raw.defaultCpus;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0.1 || v > 64) {
      throw new StdioRuntimeSettingsError('stdioRuntime.defaultCpus must be a number between 0.1 and 64');
    }
    out.defaultCpus = v;
  }

  return out;
};
