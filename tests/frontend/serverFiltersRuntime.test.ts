import type { Server } from '../../frontend/src/types';
import { getServerRuntimeKind, selectServerPage } from '../../frontend/src/utils/serverFilters';

const make = (overrides: Partial<Server>): Server =>
  ({
    name: 'srv',
    status: 'connected',
    ...overrides,
  }) as Server;

describe('server runtime filtering helpers', () => {
  it('classifies sandbox, local and remote servers', () => {
    expect(getServerRuntimeKind(make({ name: 'sb', sandboxed: true }))).toBe('sandbox');
    expect(
      getServerRuntimeKind(make({ name: 'sb-cfg', config: { type: 'stdio', sandbox: true } })),
    ).toBe('sandbox');
    expect(getServerRuntimeKind(make({ name: 'local', sandboxed: false, config: { type: 'stdio' } }))).toBe('local');
    expect(
      getServerRuntimeKind(make({ name: 'remote', config: { type: 'streamable-http', url: 'https://x' } })),
    ).toBe('remote');
  });

  it('classifies general containers distinctly from isolated sandboxes and Hub local', () => {
    expect(
      getServerRuntimeKind(
        make({
          name: 'gen-live',
          sandboxed: true,
          runtimeMode: 'general',
          config: { type: 'stdio', sandbox: { profile: 'general' } },
        }),
      ),
    ).toBe('general');
    expect(
      getServerRuntimeKind(
        make({ name: 'gen-cfg', sandboxed: true, config: { type: 'stdio', sandbox: { profile: 'general' } } }),
      ),
    ).toBe('general');
    expect(
      getServerRuntimeKind(
        make({ name: 'gen-preview', config: { type: 'stdio', sandbox: { profile: 'general' } } }),
      ),
    ).toBe('general');
    expect(
      getServerRuntimeKind(
        make({ name: 'iso', sandboxed: true, runtimeMode: 'sandbox', config: { type: 'stdio', sandbox: true } }),
      ),
    ).toBe('sandbox');
    expect(
      getServerRuntimeKind(
        make({ name: 'local-fb', runtimeMode: 'local', config: { type: 'stdio', sandbox: { profile: 'general' } } }),
      ),
    ).toBe('local');
  });

  it('sorts page results with the supplied comparator before slicing', () => {
    const a = make({ name: 'a' });
    const b = make({ name: 'b' });
    const c = make({ name: 'c' });
    const result = selectServerPage([a, b, c], 'all', '', 1, 2, '', {
      compare: (x, y) => y.name.localeCompare(x.name),
    });
    expect(result.servers.map((s) => s.name)).toEqual(['c', 'b']);
    expect(result.pagination.total).toBe(3);
  });
});
