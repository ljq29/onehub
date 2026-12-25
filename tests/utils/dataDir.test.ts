import path from 'path';
import { getDataDir } from '../../src/utils/dataDir.js';
import { getStagingRoot, getStagingStateDir } from '../../src/services/fileStaging/paths.js';

describe('getDataDir', () => {
  const original = process.env.ONEHUB_DATA_DIR;
  const originalRoot = process.env.ONEHUB_STAGING_ROOT;
  const originalState = process.env.ONEHUB_STAGING_STATE_DIR;

  afterEach(() => {
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore('ONEHUB_DATA_DIR', original);
    restore('ONEHUB_STAGING_ROOT', originalRoot);
    restore('ONEHUB_STAGING_STATE_DIR', originalState);
  });

  it('defaults to <cwd>/data', () => {
    delete process.env.ONEHUB_DATA_DIR;
    expect(getDataDir()).toBe(path.join(process.cwd(), 'data'));
  });

  it('honours ONEHUB_DATA_DIR', () => {
    process.env.ONEHUB_DATA_DIR = '/persist/onehub';
    expect(getDataDir()).toBe(path.resolve('/persist/onehub'));
  });

  it('moves the staging defaults with ONEHUB_DATA_DIR', () => {
    process.env.ONEHUB_DATA_DIR = '/persist/onehub';
    delete process.env.ONEHUB_STAGING_ROOT;
    delete process.env.ONEHUB_STAGING_STATE_DIR;
    expect(getStagingRoot()).toBe(path.resolve('/persist/onehub/uploads/staging'));
    expect(getStagingStateDir()).toBe(path.resolve('/persist/onehub/staging-state'));
  });
});
