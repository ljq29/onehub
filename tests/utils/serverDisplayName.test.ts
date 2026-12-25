import {
  generateServerNameFromDisplayName,
  validateServerName,
} from '../../src/utils/serverNameValidation.js';
import { normalizeServerConfigForPersistence } from '../../src/utils/serverConfigPersistence.js';

describe('displayName and generated server names', () => {
  it('converts Chinese display name to pinyin identifier', () => {
    const name = generateServerNameFromDisplayName('网页搜索');
    expect(name).toBe('wang_ye_sou_suo');
    expect(validateServerName(name).valid).toBe(true);
  });

  it('avoids collisions with existing names', () => {
    const name = generateServerNameFromDisplayName('网页搜索', ['wang_ye_sou_suo']);
    expect(name).toBe('wang_ye_sou_suo_2');
  });

  it('handles punctuation and emoji fallback', () => {
    const name = generateServerNameFromDisplayName('🔍');
    expect(validateServerName(name).valid).toBe(true);
  });

  it('persists displayName through config normalization', () => {
    const normalized = normalizeServerConfigForPersistence({
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'pkg'],
      displayName: '  网页搜索  ',
    });
    expect(normalized.displayName).toBe('网页搜索');
  });

  it('clears or omits displayName cleanly', () => {
    const omitted = normalizeServerConfigForPersistence({ type: 'stdio', command: 'npx' });
    expect('displayName' in omitted).toBe(false);

    const cleared = normalizeServerConfigForPersistence({
      type: 'stdio',
      command: 'npx',
      displayName: '',
    });
    expect('displayName' in cleared).toBe(true);
    expect(cleared.displayName).toBeUndefined();
  });
});
