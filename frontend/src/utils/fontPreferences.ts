import {
  fontCssVariables,
  fontStacks,
  fontStorageKeys,
  isFontOption,
  systemStacks,
  type FontCategory,
  type FontOption,
} from '../config/fonts.js';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StyleTarget {
  style: {
    setProperty: (name: string, value: string) => unknown;
    removeProperty: (name: string) => unknown;
  };
}

export function readStoredFontOption(storage: StorageLike | undefined, category: FontCategory): FontOption {
  try {
    const saved = storage?.getItem(fontStorageKeys[category]);
    return isFontOption(category, saved) ? saved : 'theme';
  } catch {
    return 'theme';
  }
}

export function persistFontOption(
  storage: StorageLike | undefined,
  category: FontCategory,
  option: FontOption,
): void {
  try {
    storage?.setItem(fontStorageKeys[category], option);
  } catch {
    // Storage can be unavailable in private browsing; inline CSS vars still apply for the session.
  }
}

export function applyFontOption(root: StyleTarget | undefined, category: FontCategory, option: FontOption): void {
  if (!root || !isFontOption(category, option)) return;
  const cssVar = fontCssVariables[category];
  if (option === 'theme') {
    root.style.removeProperty(cssVar);
    return;
  }
  const stack = option === 'system' ? systemStacks[category] : fontStacks[option];
  root.style.setProperty(cssVar, stack);
}
