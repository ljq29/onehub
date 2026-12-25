import { normalizeBasePath } from '../../src/utils/basePath.js';

describe('normalizeBasePath', () => {
  it.each([
    ['/onehub/', '/onehub'],
    ['/onehub////', '/onehub'],
    ['onehub', '/onehub'],
    ['/', ''],
    ['', ''],
    [undefined, ''],
  ])('normalizes %p to %p', (value, expected) => {
    expect(normalizeBasePath(value)).toBe(expected);
  });
});
