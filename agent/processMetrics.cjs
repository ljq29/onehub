'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS module required by agent.cjs */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const NPX_VALUE_OPTIONS = new Set([
  '--registry', '--cache', '--userconfig', '--prefix', '-C', '--workspace', '-w',
  '--shell', '--node-arg', '--loglevel', '--tag',
]);

const UVX_VALUE_OPTIONS = new Set([
  '--from', '--with', '-w', '--with-editable', '--with-requirements', '-c',
  '--constraints', '-b', '--build-constraints', '--overrides', '--env-file',
  '--python-platform', '--torch-backend', '-p', '--python', '--index', '--default-index',
  '-i', '--index-url', '--extra-index-url', '-f', '--find-links', '--index-strategy',
  '--keyring-provider', '-P', '--upgrade-package', '--upgrade-group', '--resolution',
  '--prerelease', '--prerelease-package', '--fork-strategy',
]);

const VALID_UNSCOPED = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const VALID_SCOPED = /^@[a-zA-Z0-9][a-zA-Z0-9_.-]*\/[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const isValidPackageName = (name) => Boolean(name) && (VALID_UNSCOPED.test(name) || VALID_SCOPED.test(name));

const packageNameFromNpxSpec = (spec) => {
  const idx = spec.lastIndexOf('@');
  return idx > 0 ? spec.slice(0, idx) : spec;
};

const uvxPackageNameFromSpec = (spec) => {
  let name = String(spec || '').trim();
  const extras = name.indexOf('[');
  if (extras > 0) name = name.slice(0, extras);
  const marker = name.indexOf(';');
  if (marker > 0) name = name.slice(0, marker);
  const atIndex = name.indexOf('@');
  if (atIndex > 0) name = name.slice(0, atIndex);
  const constraint = name.search(/[<>=~!]/);
  if (constraint > 0) name = name.slice(0, constraint);
  return name.trim();
};

const resolveNpxSpec = (args) => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') return args[i + 1];
    if (arg === '-p' || arg === '--package') return args[i + 1];
    if (arg.startsWith('--package=')) return arg.slice('--package='.length);
    if (arg === '-c' || arg === '--call' || arg.startsWith('--call=')) return undefined;
    if (NPX_VALUE_OPTIONS.has(arg)) { i += 1; continue; }
    if (arg.startsWith('-')) continue;
    return arg;
  }
  return undefined;
};

const resolveUvxSpec = (args) => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') return args[i + 1];
    if (arg === '--from') return args[i + 1];
    if (arg.startsWith('--from=')) return arg.slice('--from='.length);
    if (UVX_VALUE_OPTIONS.has(arg)) { i += 1; continue; }
    if (arg.startsWith('-')) continue;
    return arg;
  }
  return undefined;
};

const resolveRunnerTarget = (command, rawArgs) => {
  const bin = path.basename(String(command || '').trim());
  const args = Array.isArray(rawArgs) ? rawArgs.map(String) : [];
  if (bin === 'npx') {
    const spec = resolveNpxSpec(args);
    if (!spec) return undefined;
    const packageName = packageNameFromNpxSpec(spec);
    if (!isValidPackageName(packageName)) return undefined;
    const suffix = spec.slice(packageName.length);
    const tag = suffix.startsWith('@') ? suffix.slice(1) : '';
    return { packageName, isLatest: !tag || tag === 'latest', source: 'package-json' };
  }
  if (bin === 'uvx') {
    const spec = resolveUvxSpec(args);
    if (!spec) return undefined;
    const packageName = uvxPackageNameFromSpec(spec);
    if (!isValidPackageName(packageName)) return undefined;
    const hasExactPin = /==\s*[^\s=;]+/.test(spec);
    return { packageName, isLatest: !hasExactPin, source: 'dist-info' };
  }
  return undefined;
};

const normalizePackageName = (name) => String(name).toLowerCase().replace(/[-_.]+/g, '_');

const readStatmRssPages = (pid) => {
  try {
    const parts = fs.readFileSync(`/proc/${pid}/statm`, 'utf8').trim().split(/\s+/);
    return Number(parts[1]) || 0;
  } catch {
    return 0;
  }
};

const listChildPids = (pid) => {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim();
    if (!raw) return [];
    return raw.split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
};

const sampleProcessTree = (rootPid) => {
  const empty = { rssMb: 0, cpuTicks: 0, pids: 0, exes: [], cmdTokens: [], cwds: [] };
  if (!Number.isInteger(rootPid) || rootPid <= 0) return empty;
  const seen = new Set();
  const queue = [rootPid];
  let pages = 0;
  let cpuTicks = 0;
  const exes = new Set();
  const cmdTokens = new Set();
  const cwds = new Set();
  const pageSize = typeof os.pageSize === 'function' ? os.pageSize() : 4096;

  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    pages += readStatmRssPages(pid);
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(' ');
      const utime = Number(fields[11]);
      const stime = Number(fields[12]);
      cpuTicks += (Number.isFinite(utime) ? utime : 0) + (Number.isFinite(stime) ? stime : 0);
    } catch { /* process exited */ }
    try { exes.add(fs.readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '')); } catch { /* ignore */ }
    try { cwds.add(fs.readlinkSync(`/proc/${pid}/cwd`)); } catch { /* ignore */ }
    try {
      for (const token of fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')) {
        if (token && token.length < 8192) cmdTokens.add(token);
      }
    } catch { /* ignore */ }
    for (const child of listChildPids(pid)) queue.push(child);
  }

  return {
    rssMb: Math.round(((pages * pageSize) / (1024 * 1024)) * 10) / 10,
    cpuTicks,
    pids: seen.size,
    exes: [...exes],
    cmdTokens: [...cmdTokens],
    cwds: [...cwds],
  };
};

const safeReaddir = (dir) => {
  try { return fs.readdirSync(dir); } catch { return []; }
};

const listSortedByMtime = (dir, limit = 80) => {
  return safeReaddir(dir)
    .map((name) => {
      try { return { name, mtime: fs.statSync(path.join(dir, name)).mtimeMs }; }
      catch { return undefined; }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit)
    .map((entry) => entry.name);
};

const scanDistInfoInEnvRoot = (envRoot, packageName) => {
  const normalized = normalizePackageName(packageName);
  for (const lib of safeReaddir(path.join(envRoot, 'lib'))) {
    if (!lib.startsWith('python')) continue;
    const spDir = path.join(envRoot, 'lib', lib, 'site-packages');
    for (const file of safeReaddir(spDir)) {
      if (!file.endsWith('.dist-info')) continue;
      const base = file.slice(0, -'.dist-info'.length);
      const sep = base.lastIndexOf('-');
      if (sep <= 0 || normalizePackageName(base.slice(0, sep)) !== normalized) continue;
      let version = base.slice(sep + 1);
      try {
        const meta = fs.readFileSync(path.join(spDir, file, 'METADATA'), 'utf8');
        const match = /^Version:\s*(\S+)\s*$/m.exec(meta);
        if (match) version = match[1];
      } catch { /* fall back to directory version */ }
      if (version) return version;
    }
  }
  return undefined;
};

const candidateUvEnvRoots = (sample) => {
  const roots = new Set();
  const addRoot = (r) => { if (r && path.isAbsolute(r)) roots.add(r); };
  for (const exe of sample.exes) {
    const idx = exe.lastIndexOf('/bin/');
    if (idx > 0) addRoot(exe.slice(0, idx));
  }
  for (const token of sample.cmdTokens) {
    if (!token.startsWith('/')) continue;
    const idx = token.indexOf('/bin/');
    if (idx > 0) addRoot(token.slice(0, idx));
  }
  const direct = [...roots];
  const homeDirs = [...new Set([process.env.HOME, '/home/mcp', '/root'].filter(Boolean))];
  const uvCaches = [...new Set([
    process.env.UV_CACHE_DIR,
    ...homeDirs.map((h) => path.join(h, '.cache', 'uv')),
  ].filter(Boolean))];
  const uvTools = [...new Set([
    process.env.UV_TOOL_DIR,
    ...homeDirs.map((h) => path.join(h, '.local', 'share', 'uv', 'tools')),
  ].filter(Boolean))];
  for (const toolsDir of uvTools) {
    for (const name of listSortedByMtime(toolsDir, 40)) addRoot(path.join(toolsDir, name));
  }
  for (const cacheDir of uvCaches) {
    const envsRoot = path.join(cacheDir, 'environments-v2');
    for (const pyHash of safeReaddir(envsRoot)) {
      for (const envHash of listSortedByMtime(path.join(envsRoot, pyHash), 20)) {
        addRoot(path.join(envsRoot, pyHash, envHash));
      }
    }
    for (const archive of listSortedByMtime(path.join(cacheDir, 'archive-v0'), 80)) {
      addRoot(path.join(cacheDir, 'archive-v0', archive));
    }
  }
  return [...new Set([...direct, ...roots])];
};

const probePythonVersion = (packageName, sample) => {
  for (const envRoot of candidateUvEnvRoots(sample)) {
    try { if (!fs.statSync(envRoot).isDirectory()) continue; } catch { continue; }
    const version = scanDistInfoInEnvRoot(envRoot, packageName);
    if (version) return version;
  }
  return undefined;
};

const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
};

const probeNodeVersion = (packageName, sample) => {
  const nmRoots = new Set();
  for (const token of sample.cmdTokens) {
    const marker = '/node_modules/';
    const parts = new Set([token, ...token.split(/\s+/)]);
    for (const part of parts) {
      const idx = part.indexOf(marker);
      if (idx > 0 && part[idx - 1] !== '=') nmRoots.add(part.slice(0, idx + '/node_modules'.length));
      if (part.startsWith('node_modules/')) {
        for (const cwd of sample.cwds) nmRoots.add(path.join(cwd, 'node_modules'));
      }
    }
  }
  for (const nmRoot of nmRoots) {
    const pkg = readJson(path.join(nmRoot, packageName, 'package.json'));
    if (pkg && typeof pkg.version === 'string' && pkg.version) return pkg.version;
  }

  const homeDirs = [...new Set([process.env.NPM_CONFIG_CACHE, ...[process.env.HOME, '/home/mcp', '/root'].filter(Boolean).map((h) => path.join(h, '.npm'))].filter(Boolean))];
  for (const cacheDir of homeDirs) {
    const npxDir = path.join(cacheDir, '_npx');
    for (const entry of listSortedByMtime(npxDir, 80)) {
      const entryDir = path.join(npxDir, entry);
      const manifest = readJson(path.join(entryDir, 'package.json'));
      if (manifest) {
        const pkgs = manifest._npx?.packages;
        let matches = false;
        if (Array.isArray(pkgs)) matches = pkgs.some((s) => packageNameFromNpxSpec(String(s)) === packageName);
        else if (manifest.dependencies && typeof manifest.dependencies === 'object') matches = Object.prototype.hasOwnProperty.call(manifest.dependencies, packageName);
        if (!matches) continue;
      }
      const pkg = readJson(path.join(entryDir, 'node_modules', packageName, 'package.json'));
      if (pkg && typeof pkg.version === 'string' && pkg.version) return pkg.version;
    }
  }
  return undefined;
};

const probePackageVersion = (target, sample) => {
  if (!target || !target.packageName) return undefined;
  const version = target.source === 'dist-info'
    ? probePythonVersion(target.packageName, sample)
    : probeNodeVersion(target.packageName, sample);
  return version ? { version, source: target.source } : undefined;
};

module.exports = {
  resolveRunnerTarget,
  sampleProcessTree,
  probePackageVersion,
};
