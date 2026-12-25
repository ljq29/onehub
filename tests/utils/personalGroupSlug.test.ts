import {
  slugifyPersonalGroupSlug,
  isValidPersonalGroupSlug,
  buildInternalGroupName,
  isPersonalInternalGroupName,
} from '../../src/utils/personalGroupSlug.js';

describe('personalGroupSlug utilities', () => {
  it('slugifies mixed input into URL-safe lowercase segments', () => {
    expect(slugifyPersonalGroupSlug('  FrontEnd Tools  ')).toBe('frontend-tools');
    expect(slugifyPersonalGroupSlug('我的 分组')).toBe('group');
  });

  it('validates slugs and reserves the default slug for the default aggregate', () => {
    expect(isValidPersonalGroupSlug('frontend-1')).toBe(true);
    expect(isValidPersonalGroupSlug('default')).toBe(false);
    expect(isValidPersonalGroupSlug('-bad')).toBe(false);
    expect(isValidPersonalGroupSlug('UPPER')).toBe(false);
    expect(isValidPersonalGroupSlug('')).toBe(false);
  });

  it('builds namespaced internal group names with personal prefix', () => {
    const name = buildInternalGroupName('zhangsan', 'frontend-daily');
    expect(name).toBe('__pg__zhangsan__frontend-daily');
    expect(isPersonalInternalGroupName(name)).toBe(true);
    expect(isPersonalInternalGroupName('ordinary-group')).toBe(false);
    expect(name.length).toBeLessThanOrEqual(250);
  });
});
