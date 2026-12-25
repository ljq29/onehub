import {
  ARG_PRESETS,
  ENV_PRESETS,
  HEADER_PRESETS,
  getPresetGroups,
  pickLocalized,
} from '../../frontend/src/components/server-form/serverFormPresets.js';

describe('server form presets', () => {
  it('has unique keys per preset kind', () => {
    for (const groups of [HEADER_PRESETS, ENV_PRESETS, ARG_PRESETS]) {
      const labels = groups.flatMap((group) =>
        group.items.map((item) => (item.key ?? item.value).toLowerCase()),
      );
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it('prefills Authorization with the Bearer prefix and hides it by default', () => {
    const auth = HEADER_PRESETS.flatMap((group) => group.items).find(
      (item) => item.key === 'Authorization',
    );
    expect(auth).toBeDefined();
    expect(auth?.value).toBe('Bearer ');
    expect(auth?.visible).toBe(false);
  });

  it('keeps credential-like env keys hidden while runtime settings stay visible', () => {
    const items = ENV_PRESETS.flatMap((group) => group.items);
    const byKey = new Map(items.map((item) => [item.key, item]));
    expect(byKey.get('GITHUB_PERSONAL_ACCESS_TOKEN')?.visible).toBe(false);
    expect(byKey.get('OPENAI_API_KEY')?.visible).toBe(false);
    expect(byKey.get('DATABASE_URL')?.visible).toBe(false);
    expect(byKey.get('TZ')?.visible).toBe(true);
    expect(byKey.get('TZ')?.value).toBe('Asia/Shanghai');
    expect(byKey.get('NODE_OPTIONS')?.visible).toBe(true);
  });

  it('provides bilingual descriptions for every item', () => {
    for (const groups of [HEADER_PRESETS, ENV_PRESETS, ARG_PRESETS]) {
      for (const group of groups) {
        expect(group.group.zh).toBeTruthy();
        expect(group.group.en).toBeTruthy();
        for (const item of group.items) {
          expect(item.desc.zh).toBeTruthy();
          expect(item.desc.en).toBeTruthy();
        }
      }
    }
  });

  it('returns the matching group set and picks localized text by language', () => {
    expect(getPresetGroups('header')).toBe(HEADER_PRESETS);
    expect(getPresetGroups('env')).toBe(ENV_PRESETS);
    expect(getPresetGroups('arg')).toBe(ARG_PRESETS);
    expect(pickLocalized({ zh: '中文', en: 'English' }, 'zh-CN')).toBe('中文');
    expect(pickLocalized({ zh: '中文', en: 'English' }, 'en-US')).toBe('English');
    expect(pickLocalized(undefined, 'zh')).toBe('');
  });
});
