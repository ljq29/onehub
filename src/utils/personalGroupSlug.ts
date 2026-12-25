const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62})$/;
const INTERNAL_PREFIX = '__pg__';

export const PERSONAL_GROUP_DEFAULT_SLUG = 'default';

export const slugifyPersonalGroupSlug = (input: string): string => {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
  return cleaned || 'group';
};

export const isValidPersonalGroupSlug = (slug: string): boolean =>
  SLUG_PATTERN.test(slug) && slug !== PERSONAL_GROUP_DEFAULT_SLUG;

export const buildInternalGroupName = (username: string, slug: string): string =>
  `${INTERNAL_PREFIX}${username}__${slug}`.slice(0, 250);

export const isPersonalInternalGroupName = (name: string): boolean =>
  name.startsWith(INTERNAL_PREFIX);
