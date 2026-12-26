import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  buildNpxSelfCleanSpawn,
  NPX_CACHE_CLEANER_SCRIPT,
} from '../../src/services/sandbox/npxCacheCleanerScript.js';
import { pinRunnerPackageArg } from '../../src/utils/cacheUtils.js';

const cjsRequire = createRequire(path.join(process.cwd(), 'package.json'));
const {
  resolveNpxPackageSpecs,
  packageNameFromSpec,
  withSpecVersion,
  applyNpxCacheJob,
} = cjsRequire(path.join(process.cwd(), 'agent/packageCache.cjs')) as {
  resolveNpxPackageSpecs: (args: string[]) => string[];
  packageNameFromSpec: (spec: string) => string;
  withSpecVersion: (spec: string, version?: string) => string;
  applyNpxCacheJob: (payload: Record<string, unknown>) => {
    removed?: number;
    moved?: Array<{ from: string; to: string }>;
  };
};

const writeEntry = (
  cacheDir: string,
  hash: string,
  manifest: Record<string, unknown>,
  marker = 'v1',
) => {
  const dir = path.join(cacheDir, hash);
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, 'node_modules', 'marker.txt'), marker);
};

describe('packageCache (agent CJS)', () => {
  let tmp: string;
  let cacheDir: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onehub-pkg-cache-'));
    cacheDir = path.join(tmp, '.npm', '_npx');
    fs.mkdirSync(cacheDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('matches npm 11 _npx.packages specs and npm 10 dependencies without touching unrelated entries', () => {
    writeEntry(cacheDir, 'npm11-hit', { _npx: { packages: ['foo@latest'] }, dependencies: { foo: '1.0.0' } });
    writeEntry(cacheDir, 'npm10-hit', { dependencies: { foo: '1.0.0' } });
    writeEntry(cacheDir, 'scoped-hit', { _npx: { packages: ['@scope/bar@latest'] } });
    writeEntry(cacheDir, 'other', { dependencies: { baz: '2.0.0' } });

    expect(resolveNpxPackageSpecs(['-y', 'foo@latest', '--verbose'])).toEqual(['foo@latest']);
    expect(resolveNpxPackageSpecs(['--package', 'a@1', '-p', '@scope/bar@2', 'ignored'])).toEqual([
      'a@1',
      '@scope/bar@2',
    ]);
    expect(packageNameFromSpec('@scope/bar@1.2.3')).toBe('@scope/bar');
    expect(packageNameFromSpec('plain@latest')).toBe('plain');
    expect(withSpecVersion('@scope/bar@1', '2.0.0')).toBe('@scope/bar@2.0.0');

    const removed = applyNpxCacheJob({ cacheDir, mode: 'remove', specs: ['foo@latest'] });
    expect(removed.removed).toBe(2);
    const scopedRemoved = applyNpxCacheJob({ cacheDir, mode: 'remove', specs: ['@scope/bar@latest'] });
    expect(scopedRemoved.removed).toBe(1);
    expect(fs.existsSync(path.join(cacheDir, 'other'))).toBe(true);
  });

  it('backs up, restores exact directory contents, and drops backups cleanly', () => {
    writeEntry(cacheDir, 'hash-a', { dependencies: { foo: '1.0.0' } }, 'old-content');
    writeEntry(cacheDir, 'other', { dependencies: { other: '1.0.0' } });

    const b = applyNpxCacheJob({ cacheDir, mode: 'backup', specs: ['foo'], suffix: '-bak-op1' });
    expect(b.moved).toEqual([{ from: 'hash-a', to: 'hash-a-bak-op1' }]);
    expect(fs.existsSync(path.join(cacheDir, 'hash-a'))).toBe(false);

    writeEntry(cacheDir, 'hash-a', { dependencies: { foo: '2.0.0' } }, 'broken-new-content');
    applyNpxCacheJob({ cacheDir, mode: 'restore', moves: b.moved });
    expect(fs.readFileSync(path.join(cacheDir, 'hash-a', 'node_modules', 'marker.txt'), 'utf8')).toBe(
      'old-content',
    );

    applyNpxCacheJob({ cacheDir, mode: 'drop-backups', names: ['hash-a-bak-op1'] });
    expect(fs.readdirSync(cacheDir).sort()).toEqual(['hash-a', 'other']);
    expect(fs.readdirSync(cacheDir)).not.toContain('hash-a-bak-op1');
  });

  it('refuses to operate outside an _npx directory', () => {
    expect(() => applyNpxCacheJob({ cacheDir: tmp, mode: 'remove', specs: ['foo'] })).toThrow(
      /non-_npx/,
    );
  });

  it('buildNpxSelfCleanSpawn runs the cleaner in-process env and execs the real command with exact args', () => {
    const homeNpm = path.join(tmp, 'self-home', '.npm');
    writeEntry(path.join(homeNpm, '_npx'), 'target-entry', { dependencies: { foo: '1.0.0' } });
    writeEntry(path.join(homeNpm, '_npx'), 'keep-entry', { dependencies: { keep: '1.0.0' } });

    const wrapped = buildNpxSelfCleanSpawn('npx', ['-y', 'foo', '--flag'], ['foo']);
    expect(wrapped.command).toBe('/bin/sh');
    expect(wrapped.args.slice(0, 2)).toEqual(['-c', expect.any(String)]);

    // Replace trailing real command with a node probe that prints remaining args + cwd check.
    const probe = path.join(tmp, 'probe.js');
    fs.writeFileSync(probe, 'console.log(JSON.stringify(process.argv.slice(2)))');

    // Use buildNpxSelfCleanSpawn with npx name overridden through PATH stub for deterministic exec verification.
    const binDir = path.join(tmp, 'bin');
    fs.mkdirSync(binDir);
    const npxStub = path.join(binDir, 'npx');
    fs.writeFileSync(
      npxStub,
      `#!${process.execPath}\nconsole.log('REAL_ARGS:' + JSON.stringify(process.argv.slice(2)));\n`,
    );
    fs.chmodSync(npxStub, 0o755);

    const spec = buildNpxSelfCleanSpawn('npx', ['-y', 'foo@latest', 'arg with space'], ['foo@latest']);
    const out = execFileSync(spec.command, spec.args, {
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        HOME: path.join(tmp, 'self-home'),
        npm_config_cache: homeNpm,
      },
      encoding: 'utf8',
    });
    expect(out).toContain('REAL_ARGS:["-y","foo@latest","arg with space"]');
    expect(fs.existsSync(path.join(homeNpm, '_npx', 'target-entry'))).toBe(false);
    expect(fs.existsSync(path.join(homeNpm, '_npx', 'keep-entry'))).toBe(true);

    // Also verify the raw legacy node -e invocation path parses argv specs at slice(1).
    writeEntry(path.join(homeNpm, '_npx'), 'target2', { dependencies: { foo: '1.0.0' } });
    execFileSync(process.execPath, ['-e', NPX_CACHE_CLEANER_SCRIPT, 'foo@1.2.3'], {
      env: { ...process.env, npm_config_cache: homeNpm },
    });
    expect(fs.existsSync(path.join(homeNpm, '_npx', 'target2'))).toBe(false);
  });

  it('pinRunnerPackageArg replaces only the package spec token for npx and uvx', () => {
    expect(pinRunnerPackageArg('npx', ['-y', 'foo@1.0.0', '--port', '1'], 'foo@2.0.0')).toEqual([
      '-y',
      'foo@2.0.0',
      '--port',
      '1',
    ]);
    expect(pinRunnerPackageArg('npx', ['--package', 'foo', 'foo-bin'], 'foo@2.0.0')).toEqual([
      '--package',
      'foo@2.0.0',
      'foo-bin',
    ]);
    expect(pinRunnerPackageArg('uvx', ['--python', '3.12', 'mcp-pkg==1.0.0', 'serve'], 'mcp-pkg==2.0.0')).toEqual([
      '--python',
      '3.12',
      'mcp-pkg==2.0.0',
      'serve',
    ]);
  });
});
