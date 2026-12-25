import { getAppRootPath, loadRuntimeConfig } from '../../frontend/src/utils/runtime.js';

describe('frontend runtime configuration', () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  });

  it('loads configuration from the current BASE_PATH entry path', async () => {
    globalThis.window = {
      location: { pathname: '/onehub/' },
    } as Window & typeof globalThis;
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: { basePath: '/onehub', version: 'dev', name: 'onehub' },
      }),
    }) as unknown as typeof fetch;

    await expect(loadRuntimeConfig()).resolves.toEqual({
      basePath: '/onehub',
      version: 'dev',
      name: 'onehub',
    });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/onehub/config',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it.each([
    ['', '/'],
    ['/onehub', '/onehub/'],
    ['/nested/onehub', '/nested/onehub/'],
  ])('returns the dashboard root for base path "%s"', (basePath, expected) => {
    globalThis.window = {
      __ONEHUB_CONFIG__: { basePath, version: 'dev', name: 'onehub' },
    } as unknown as Window & typeof globalThis;

    expect(getAppRootPath()).toBe(expected);
  });
});
