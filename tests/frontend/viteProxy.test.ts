import { createDevProxyConfig } from '../../frontend/viteProxy.js';

describe('createDevProxyConfig', () => {
  it('prefixes the development API proxy with BASE_PATH', () => {
    expect(Object.keys(createDevProxyConfig('/onehub/'))).toEqual([
      '/onehub/api',
      '/onehub/branding',
      '/onehub/config',
      '/onehub/public-config',
    ]);
  });

  it('keeps root proxy paths when BASE_PATH is empty', () => {
    expect(Object.keys(createDevProxyConfig(''))).toEqual([
      '/api',
      '/branding',
      '/config',
      '/public-config',
    ]);
  });
});
