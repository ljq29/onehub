import { fontStacks, isFontOption, systemStacks } from '../../frontend/src/config/fonts.js';
import {
  applyFontOption,
  persistFontOption,
  readStoredFontOption,
} from '../../frontend/src/utils/fontPreferences.js';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    dump: () => Object.fromEntries(data),
  };
}

function createStyleTarget() {
  const props = new Map<string, string>();
  return {
    style: {
      setProperty: (key: string, value: string) => props.set(key, value),
      removeProperty: (key: string) => props.delete(key),
    },
    props,
  };
}

describe('fontPreferences', () => {
  it('falls back to theme default when nothing is stored or value is unknown', () => {
    const storage = createMemoryStorage({ 'font-sans': 'comic-sans', 'font-mono': 'papyrus' });
    expect(readStoredFontOption(storage, 'sans')).toBe('theme');
    expect(readStoredFontOption(storage, 'mono')).toBe('theme');
    expect(readStoredFontOption(undefined, 'sans')).toBe('theme');
  });

  it('validates options per category so sans fonts cannot be applied to mono', () => {
    expect(isFontOption('sans', 'manrope')).toBe(true);
    expect(isFontOption('mono', 'manrope')).toBe(false);
    expect(isFontOption('mono', 'fira-code')).toBe(true);
    expect(isFontOption('sans', 'fira-code')).toBe(false);
  });

  it('persists and reads back sans and mono selections independently', () => {
    const storage = createMemoryStorage();
    persistFontOption(storage, 'sans', 'manrope');
    persistFontOption(storage, 'mono', 'fira-code');
    expect(storage.dump()).toEqual({ 'font-sans': 'manrope', 'font-mono': 'fira-code' });
    expect(readStoredFontOption(storage, 'sans')).toBe('manrope');
    expect(readStoredFontOption(storage, 'mono')).toBe('fira-code');
  });

  it('survives storage exceptions on read and write', () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readStoredFontOption(brokenStorage, 'sans')).toBe('theme');
    expect(() => persistFontOption(brokenStorage, 'mono', 'fira-code')).not.toThrow();
  });

  it('removes inline override for theme option and sets explicit stacks otherwise', () => {
    const root = createStyleTarget();
    applyFontOption(root, 'sans', 'inter');
    expect(root.props.get('--font-sans')).toBe(fontStacks.inter);

    applyFontOption(root, 'sans', 'theme');
    expect(root.props.has('--font-sans')).toBe(false);

    applyFontOption(root, 'mono', 'fira-code');
    expect(root.props.get('--font-mono')).toBe(fontStacks['fira-code']);

    applyFontOption(root, 'mono', 'system');
    expect(root.props.get('--font-mono')).toBe(systemStacks.mono);

    applyFontOption(root, 'mono', 'theme');
    expect(root.props.has('--font-mono')).toBe(false);
  });

  it('includes CJK sans fallback inside every monospace stack', () => {
    expect(fontStacks['jetbrains-mono']).toContain('PingFang SC');
    expect(fontStacks['jetbrains-mono']).toContain('Microsoft YaHei');
    expect(fontStacks['fira-code']).toContain('PingFang SC');
    expect(systemStacks.mono).toContain('PingFang SC');
  });

  it('handles missing root or invalid option without throwing', () => {
    const root = createStyleTarget();
    expect(() => applyFontOption(undefined, 'sans', 'inter')).not.toThrow();
    applyFontOption(root, 'sans', 'fira-code');
    expect(root.props.has('--font-sans')).toBe(false);
  });
});
