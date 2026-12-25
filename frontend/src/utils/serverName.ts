import { pinyin } from 'pinyin-pro';

/**
 * Frontend server-name helpers.
 *
 * Server names become part of downstream tool identifiers
 * (`${serverName}-${toolName}`), so the MCP tool-name charset applies to them
 * indirectly. These helpers mirror the backend rule in
 * `src/utils/serverNameValidation.ts`.
 */

export const SERVER_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

export const SERVER_NAME_MAX_LENGTH = 128;

export const isValidServerName = (name: string): boolean => {
  const trimmed = name.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= SERVER_NAME_MAX_LENGTH &&
    SERVER_NAME_PATTERN.test(trimmed) &&
    !trimmed.includes('..')
  );
};

/**
 * Turn an arbitrary string (e.g. an official Registry reverse-DNS name like
 * `io.github.user/weather`) into a charset-safe server name. Characters
 * outside `[A-Za-z0-9._-]` become `-`; consecutive dots collapse; leading /
 * trailing hyphens are trimmed and the result is length-capped. Falls back to
 * `'server'` for an empty result.
 */
export const slugifyServerName = (name: string): string => {
  const slugged = name
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^-+|-+$/g, '')
    .slice(0, SERVER_NAME_MAX_LENGTH);
  return slugged || 'server';
};

export const generateServerNameFromDisplayName = (
  displayName: string,
  existingNames: Iterable<string> = [],
): string => {
  const py = pinyin(displayName.trim(), {
    toneType: 'none',
    separator: '_',
    nonZh: 'consecutive',
  });
  let base = py
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
    .slice(0, 100)
    .replace(/_+$/g, '');
  if (!isValidServerName(base)) {
    base = 'server';
  }

  const used = new Set<string>();
  for (const name of existingNames) {
    used.add(name);
    used.add(name.toLowerCase());
  }

  let candidate = base;
  let suffix = 2;
  while (used.has(candidate) || used.has(candidate.toLowerCase())) {
    candidate = `${base}_${suffix}`;
    suffix++;
  }
  return candidate;
};

export const getServerDisplayName = (server: {
  name: string;
  config?: { displayName?: string };
}): string => server.config?.displayName?.trim() || server.name;
