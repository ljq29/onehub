import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const localRequire = createRequire(path.join(process.cwd(), 'package.json'));
const { resolveRunnerTarget, sampleProcessTree, probePackageVersion } = localRequire(
  path.join(process.cwd(), 'agent/processMetrics.cjs'),
) as {
  resolveRunnerTarget: (command: string, args: string[]) => { packageName: string; isLatest: boolean; source: string } | undefined;
  sampleProcessTree: (pid: number) => { rssMb: number; cpuTicks: number; pids: number; exes: string[]; cmdTokens: string[]; cwds: string[] };
  probePackageVersion: (
    target: { packageName: string; source: string },
    sample: { exes: string[]; cmdTokens: string[]; cwds: string[] },
  ) => { version: string; source: string } | undefined;
};
const { createAgent } = localRequire(path.join(process.cwd(), 'agent/agent.cjs')) as {
  createAgent: (opts: Record<string, unknown>) => {
    start: () => Promise<{ port: number }>;
    close: () => Promise<void>;
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('agent process package version and metrics probe', () => {
  it('parses npm/uvx runner specs including latest and pinned forms', () => {
    expect(resolveRunnerTarget('npx', ['@playwright/mcp@latest', '--headless'])).toEqual({
      packageName: '@playwright/mcp',
      isLatest: true,
      source: 'package-json',
    });
    expect(resolveRunnerTarget('npx', ['@playwright/mcp@0.0.88'])).toEqual({
      packageName: '@playwright/mcp',
      isLatest: false,
      source: 'package-json',
    });
    expect(resolveRunnerTarget('uvx', ['markitdown-mcp'])).toMatchObject({
      packageName: 'markitdown-mcp',
      isLatest: true,
    });
    expect(resolveRunnerTarget('uvx', ['markitdown-mcp==0.0.1a9'])).toMatchObject({
      isLatest: false,
    });
    expect(resolveRunnerTarget('python', ['-m', 'http.server'])).toBeUndefined();
  });

  it('resolves Node package versions from node_modules paths and Python versions from dist-info', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onehub-probe-test-'));
    try {
      const pkgDir = path.join(tmp, 'node_modules', '@scope', 'demo-mcp');
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@scope/demo-mcp', version: '4.5.6' }));
      const nodeVersion = probePackageVersion(
        { packageName: '@scope/demo-mcp', source: 'package-json' },
        { exes: [], cmdTokens: [`node ${path.join(pkgDir, 'dist', 'index.js')}`], cwds: [] },
      );
      expect(nodeVersion).toEqual({ version: '4.5.6', source: 'package-json' });

      const envRoot = path.join(tmp, 'venv');
      const sp = path.join(envRoot, 'lib', 'python3.13', 'site-packages', 'markitdown_mcp-0.0.1a9.dist-info');
      fs.mkdirSync(sp, { recursive: true });
      fs.mkdirSync(path.join(envRoot, 'bin'), { recursive: true });
      fs.writeFileSync(path.join(sp, 'METADATA'), 'Name: markitdown-mcp\nVersion: 0.0.1a9\n');
      const pyVersion = probePackageVersion(
        { packageName: 'markitdown-mcp', source: 'dist-info' },
        { exes: [path.join(envRoot, 'bin', 'python')], cmdTokens: [], cwds: [] },
      );
      expect(pyVersion).toEqual({ version: '0.0.1a9', source: 'dist-info' });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('samples real process tree RSS, CPU ticks and PID count', async () => {
    const { spawn } = await import('node:child_process');
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    try {
      await sleep(150);
      const sample = sampleProcessTree(child.pid!);
      expect(sample.pids).toBeGreaterThanOrEqual(1);
      expect(sample.rssMb).toBeGreaterThan(0);
      expect(sample.cpuTicks).toBeGreaterThanOrEqual(0);
    } finally {
      child.kill('SIGKILL');
    }
  });

  it('serves packageVersion, packageVersionSource and cpuPct from the agent /v1/processes API', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onehub-agent-api-test-'));
    const token = 'agent-metrics-test-token';
    const pkgDir = path.join(tmp, 'node_modules', 'demo-mcp');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: 'demo-mcp', version: '2.4.6' }));
    const serverScript = path.join(pkgDir, 'index.js');
    fs.writeFileSync(serverScript, 'setInterval(() => {}, 1000);');
    const npxBin = path.join(tmp, 'npx');
    fs.writeFileSync(
      npxBin,
      `#!${process.execPath}\nconst { spawn } = require('node:child_process');\nconst c = spawn(process.execPath, [${JSON.stringify(serverScript)}], { stdio: 'inherit' });\nc.on('exit', (code) => process.exit(code ?? 0));\n`,
    );
    fs.chmodSync(npxBin, 0o755);

    const agent = createAgent({
      port: 0,
      token,
      dataDir: path.join(tmp, 'data'),
      homeDir: path.join(tmp, 'home'),
      maxProcesses: 5,
      disconnectGraceMs: 300,
    });
    const addr = await agent.start();
    const base = `http://127.0.0.1:${addr.port}`;
    let processId = '';
    try {
      const create = await fetch(`${base}/v1/processes`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: npxBin, args: ['demo-mcp'], processKey: 'srv:demo-mcp|shared', uidClass: 'shared' }),
      });
      expect(create.status).toBe(201);
      processId = (await create.json()).processId;

      let found: any;
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const res = await fetch(`${base}/v1/processes`, { headers: { Authorization: `Bearer ${token}` } });
        const list = await res.json();
        found = list.processes.find((p: any) => p.processId === processId);
        if (found?.packageVersion === '2.4.6') break;
        await sleep(100);
      }
      expect(found?.packageVersion).toBe('2.4.6');
      expect(found?.packageVersionSource).toBe('package-json');
      expect(found?.packageName).toBe('demo-mcp');
      expect(typeof found?.cpuPct).toBe('number');
      expect(found?.pids).toBeGreaterThanOrEqual(1);
      expect(found?.rssMb).toBeGreaterThan(0);
    } finally {
      if (processId) {
        await fetch(`${base}/v1/processes/${processId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => undefined);
      }
      await agent.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 20_000);
});
