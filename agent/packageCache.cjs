/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS module run directly by Node in sandbox images */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const NPX_VALUE_OPTIONS = new Set([
  '--registry',
  '--cache',
  '--userconfig',
  '--prefix',
  '-C',
  '--workspace',
  '-w',
  '--shell',
  '--node-arg',
  '--loglevel',
  '--tag',
]);

const SAFE_ENTRY_NAME = /^[a-zA-Z0-9_.-]+$/;

const isSafeEntryName = (name) =>
  typeof name === 'string' && SAFE_ENTRY_NAME.test(name) && name !== '.' && name !== '..';

const packageNameFromSpec = (spec) => {
  const s = String(spec || '');
  const separator = s.lastIndexOf('@');
  return separator > 0 ? s.slice(0, separator) : s;
};

const withSpecVersion = (spec, version) => {
  if (!version) return String(spec);
  return `${packageNameFromSpec(spec)}@${version}`;
};

const resolveNpxPackageSpecs = (args) => {
  const list = Array.isArray(args) ? args.map(String) : [];
  const specs = [];
  let explicit = false;

  for (let i = 0; i < list.length; i += 1) {
    const arg = list[i];
    if (arg === '--') {
      const next = list[i + 1];
      if (!explicit && next !== undefined) specs.push(next);
      break;
    }
    if (arg === '-p' || arg === '--package') {
      const value = list[i + 1];
      if (value !== undefined) {
        if (value) specs.push(value);
        explicit = true;
      }
      i += 1;
      continue;
    }
    if (arg.startsWith('--package=')) {
      const value = arg.slice('--package='.length);
      if (value) {
        specs.push(value);
        explicit = true;
      }
      continue;
    }
    if (arg === '-c' || arg === '--call' || arg.startsWith('--call=')) break;
    if (NPX_VALUE_OPTIONS.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) continue;
    if (!explicit) specs.push(arg);
    break;
  }
  return specs.filter((s) => typeof s === 'string' && s.length > 0);
};

const entryMatchesSpecs = (manifest, specs) => {
  if (!manifest || typeof manifest !== 'object') return false;
  const packages = manifest._npx && manifest._npx.packages;
  if (Array.isArray(packages)) {
    return packages.some((pkg) => specs.includes(pkg));
  }
  const dependencies = manifest.dependencies;
  if (dependencies && typeof dependencies === 'object') {
    const names = new Set(specs.map(packageNameFromSpec));
    return Object.keys(dependencies).some((name) => names.has(name));
  }
  return false;
};

const findMatchingNpxEntries = (cacheDir, specs) => {
  if (!Array.isArray(specs) || specs.length === 0) return [];
  let entries;
  try {
    entries = fs.readdirSync(cacheDir);
  } catch {
    return [];
  }
  const matched = [];
  for (const entry of entries) {
    if (!isSafeEntryName(entry)) continue;
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(cacheDir, entry, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    if (entryMatchesSpecs(manifest, specs)) matched.push(entry);
  }
  return matched;
};

const removeRecursiveSync = (targetPath) => {
  if (!fs.existsSync(targetPath)) return;
  if (typeof fs.rmSync === 'function') {
    fs.rmSync(targetPath, { recursive: true, force: true });
  } else {
    fs.rmdirSync(targetPath, { recursive: true });
  }
};

const rmEntry = (cacheDir, name) => {
  if (!isSafeEntryName(name)) return;
  removeRecursiveSync(path.join(cacheDir, name));
};

const applyNpxCacheJob = (payload) => {
  const cacheDir = path.resolve(String(payload.cacheDir || ''));
  if (!cacheDir || cacheDir === path.parse(cacheDir).root || !cacheDir.endsWith('_npx')) {
    throw new Error(`Refusing to operate on non-_npx cache directory: ${cacheDir}`);
  }
  const mode = payload.mode;
  const result = { removed: 0, moved: [], skipped: 0 };

  if (mode === 'remove') {
    const names = payload.specs ? findMatchingNpxEntries(cacheDir, payload.specs) : [];
    for (const name of names) {
      rmEntry(cacheDir, name);
      result.removed += 1;
    }
    return result;
  }

  if (mode === 'backup') {
    const suffix = String(payload.suffix || '');
    if (!suffix.startsWith('-bak-') || !SAFE_ENTRY_NAME.test(suffix)) {
      throw new Error(`Invalid backup suffix: ${suffix}`);
    }
    const names = findMatchingNpxEntries(cacheDir, payload.specs);
    for (const name of names) {
      const backupName = `${name}${suffix}`;
      const originalPath = path.join(cacheDir, name);
      const backupPath = path.join(cacheDir, backupName);
      rmEntry(cacheDir, backupName);
      fs.renameSync(originalPath, backupPath);
      result.moved.push({ from: name, to: backupName });
    }
    return result;
  }

  if (mode === 'restore') {
    const moves = Array.isArray(payload.moves) ? payload.moves : [];
    for (const move of moves) {
      if (!move || !isSafeEntryName(move.from) || !isSafeEntryName(move.to)) continue;
      const originalPath = path.join(cacheDir, move.from);
      const backupPath = path.join(cacheDir, move.to);
      if (!fs.existsSync(backupPath)) continue;
      removeRecursiveSync(originalPath);
      fs.renameSync(backupPath, originalPath);
      result.moved.push(move);
    }
    return result;
  }

  if (mode === 'drop-backups') {
    const names = Array.isArray(payload.names) ? payload.names : [];
    for (const name of names) {
      if (!isSafeEntryName(name) || !name.includes('-bak-')) continue;
      rmEntry(cacheDir, name);
      result.removed += 1;
    }
    return result;
  }

  throw new Error(`Unknown cache job mode: ${mode}`);
};

module.exports = {
  resolveNpxPackageSpecs,
  packageNameFromSpec,
  withSpecVersion,
  entryMatchesSpecs,
  findMatchingNpxEntries,
  applyNpxCacheJob,
};

if (require.main === module) {
  try {
    const raw = process.argv[2] || '{}';
    const payload = JSON.parse(raw);
    const out = applyNpxCacheJob(payload);
    process.stdout.write(`${JSON.stringify({ ok: true, ...out })}\n`);
    process.exit(0);
  } catch (err) {
    process.stderr.write(`${err && err.message ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
