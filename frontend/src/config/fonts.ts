export const sansFonts = ['theme', 'inter', 'manrope', 'system'] as const;
export const monoFonts = ['theme', 'jetbrains-mono', 'fira-code', 'system'] as const;

export type SansFont = (typeof sansFonts)[number];
export type MonoFont = (typeof monoFonts)[number];
export type FontCategory = 'sans' | 'mono';
export type FontOption = SansFont | MonoFont;

const CJK_SANS_FALLBACK = "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC'";

export const fontStacks: Record<Exclude<FontOption, 'theme' | 'system'>, string> = {
  inter: `'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, ${CJK_SANS_FALLBACK}, sans-serif`,
  manrope: `'Manrope', ui-sans-serif, system-ui, ${CJK_SANS_FALLBACK}, sans-serif`,
  'jetbrains-mono': `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', ${CJK_SANS_FALLBACK}, monospace`,
  'fira-code': `'Fira Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', ${CJK_SANS_FALLBACK}, monospace`,
};

export const systemStacks: Record<FontCategory, string> = {
  sans: `ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, ${CJK_SANS_FALLBACK}, sans-serif`,
  mono: `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', ${CJK_SANS_FALLBACK}, monospace`,
};

export const fontCssVariables: Record<FontCategory, string> = {
  sans: '--font-sans',
  mono: '--font-mono',
};

export const fontStorageKeys: Record<FontCategory, string> = {
  sans: 'font-sans',
  mono: 'font-mono',
};

export const fontBrandLabels: Record<string, string> = {
  inter: 'Inter',
  manrope: 'Manrope',
  'jetbrains-mono': 'JetBrains Mono',
  'fira-code': 'Fira Code',
};

export const fontsByCategory = {
  sans: sansFonts,
  mono: monoFonts,
} as const;

export function isFontOption(category: FontCategory, value: unknown): value is FontOption {
  return typeof value === 'string' && (fontsByCategory[category] as readonly string[]).includes(value);
}
