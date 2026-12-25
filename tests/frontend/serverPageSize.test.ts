import {
  DEFAULT_SERVERS_PER_PAGE,
  normalizeServerPageSize,
  readInitialServersPerPage,
  SERVER_PAGE_SIZE_OPTIONS,
  SERVERS_PER_PAGE_KEY,
} from '../../frontend/src/utils/serverPageSize';

describe('servers page size preference', () => {
  it('defaults to 20 and offers only 20/50/100', () => {
    expect(DEFAULT_SERVERS_PER_PAGE).toBe(20);
    expect(SERVER_PAGE_SIZE_OPTIONS).toEqual([20, 50, 100]);
    expect(readInitialServersPerPage({ getItem: () => null })).toBe(20);
  });

  it('reads and validates stored localStorage values', () => {
    const storageWith = (value: string | null) => ({
      getItem: (key: string) => {
        expect(key).toBe(SERVERS_PER_PAGE_KEY);
        return value;
      },
    });
    expect(readInitialServersPerPage(storageWith('20'))).toBe(20);
    expect(readInitialServersPerPage(storageWith('50'))).toBe(50);
    expect(readInitialServersPerPage(storageWith('100'))).toBe(100);
    expect(readInitialServersPerPage(storageWith('5'))).toBe(20);
    expect(readInitialServersPerPage(storageWith('abc'))).toBe(20);
    expect(normalizeServerPageSize(10)).toBe(20);
  });

  it('falls back to 20 when localStorage throws', () => {
    expect(
      readInitialServersPerPage({
        getItem: () => {
          throw new Error('denied');
        },
      }),
    ).toBe(20);
  });
});
