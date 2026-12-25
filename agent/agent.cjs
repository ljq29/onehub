/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS script run directly by Node in sandbox images */
'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sampleProcessTree, resolveRunnerTarget, probePackageVersion } = require('./processMetrics.cjs');

const MAX_JSON_BODY = 2 * 1024 * 1024;
const DEFAULT_MAX_STDIN_QUEUE = 16 * 1024 * 1024;

const DEFAULT_MIRRORS = {
  npm_config_registry: 'https://registry.npmmirror.com',
  UV_DEFAULT_INDEX: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  PIP_INDEX_URL: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  PLAYWRIGHT_DOWNLOAD_HOST: 'https://npmmirror.com/mirrors/playwright',
  PLAYWRIGHT_MCP_SANDBOX: 'false',
};

const positiveInt = (value, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

const safeEqual = (a, b) => {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  return ba.length === bb.length && ba.length > 0 && crypto.timingSafeEqual(ba, bb);
};

const readBody = (req, limit) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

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

const processTreeRssMb = (rootPid) => {
  if (!Number.isInteger(rootPid) || rootPid <= 0) return 0;
  const seen = new Set();
  const queue = [rootPid];
  let pages = 0;
  const pageSize = os.pageSize ? os.pageSize() : 4096;
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    pages += readStatmRssPages(pid);
    for (const child of listChildPids(pid)) queue.push(child);
  }
  return Math.round((pages * pageSize) / (1024 * 1024) * 10) / 10;
};

const isRootUser = () => typeof process.getuid !== 'function' || process.getuid() === 0;

const ensureOwnedDir = (dir, uid, gid, mode = 0o700) => {
  fs.mkdirSync(dir, { recursive: true, mode });
  const st = fs.statSync(dir);
  if ((st.mode & 0o7777) !== mode) fs.chmodSync(dir, mode);
  if (isRootUser() && (st.uid !== uid || st.gid !== gid)) fs.chownSync(dir, uid, gid);
};

function createAgent(options = {}) {
  const port = options.port === 0 ? 0 : positiveInt(options.port ?? process.env.AGENT_PORT, 8000);
  const token = String(options.token ?? process.env.AGENT_TOKEN ?? '').trim();
  if (!token && !options.allowMissingTokenForTest) {
    throw new Error('AGENT_TOKEN is required');
  }
  const maxProcesses = positiveInt(
    options.maxProcesses ?? process.env.AGENT_MAX_PROCESSES,
    50,
  );
  const dataDir = options.dataDir || process.env.AGENT_DATA_DIR || '/data';
  const homeDir = options.homeDir || process.env.AGENT_HOME_DIR || '/home/mcp';
  const disconnectGraceMs = positiveInt(
    options.disconnectGraceMs ?? process.env.AGENT_DISCONNECT_GRACE_MS,
    10_000,
  );
  const maxStdinQueue = positiveInt(process.env.AGENT_MAX_STDIN_QUEUE, DEFAULT_MAX_STDIN_QUEUE);
  const registerUrl = (options.registerUrl || process.env.POOL_REGISTER_URL || '').trim();
  const registerToken = String(
    options.registerToken || process.env.POOL_REGISTER_TOKEN || token || '',
  ).trim();
  const heartbeatIntervalMs = positiveInt(
    options.heartbeatIntervalMs ?? process.env.AGENT_HEARTBEAT_INTERVAL_MS,
    10_000,
  );

  const processes = new Map();
  const liveUidByHash = new Map();
  const liveHashByUid = new Map();
  let draining = false;
  let startedAt = Date.now();
  const runnerId = String(process.env.POOL_RUNNER_ID || process.env.HOSTNAME || os.hostname() || '').trim();

  const activeProcesses = () => {
    let n = 0;
    for (const p of processes.values()) if (!p.exited) n++;
    return n;
  };

  const activePersonal = () => {
    let n = 0;
    for (const p of processes.values()) if (!p.exited && p.uidClass === 'personal') n++;
    return n;
  };

  const allocateUid = (uidClass, principalHash) => {
    if (uidClass !== 'personal') return { uid: 1000, gid: 1000 };
    const existing = liveUidByHash.get(principalHash);
    if (existing !== undefined && !liveHashByUid.has(existing)) {
      return { uid: existing, gid: existing };
    }
    if (existing !== undefined) {
      const cur = liveHashByUid.get(existing);
      if (cur === principalHash) return { uid: existing, gid: existing };
    }
    const digest = crypto.createHash('sha256').update(String(principalHash)).digest();
    const base = 20_000 + (digest.readUInt32BE(0) % 100_000);
    let candidate = base;
    for (let i = 0; i < 100_000; i++) {
      const owner = liveHashByUid.get(candidate);
      if (owner === undefined || owner === principalHash) {
        return { uid: candidate, gid: candidate };
      }
      candidate = 20_000 + ((candidate - 20_000 + 1) % 100_000);
    }
    throw Object.assign(new Error('no free personal uid available'), { statusCode: 503 });
  };

  const prepareDirs = (uidClass, uid, gid) => {
    if (uidClass !== 'personal') {
      ensureOwnedDir(homeDir, 1000, 1000, 0o755);
      const tmpDir = '/tmp';
      return { home: homeDir, tmp: tmpDir, browserCache: path.join(homeDir, '.cache/ms-playwright') };
    }
    const usersRoot = path.join(dataDir, 'users');
    ensureOwnedDir(usersRoot, 0, 0, 0o755);
    const userDir = path.join(usersRoot, `u-${uid}`);
    if (!fs.existsSync(userDir)) {
      // Build the whole tree while still root-owned 0755, chown/chmod deepest-first
      // (children before parents). Existing 0700 user trees are never traversed by root
      // because root here has no CAP_DAC_OVERRIDE.
      const allDirs = [
        userDir,
        ...['tmp', '.npm', '.cache', '.cache/uv', '.cache/pip'].map((sub) => path.join(userDir, sub)),
      ];
      for (const dir of allDirs) fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
      const deepestFirst = [...allDirs].sort((a, b) => b.length - a.length);
      for (const dir of deepestFirst) ensureOwnedDir(dir, uid, gid, 0o700);
    }
    const tmpDir = path.join(userDir, 'tmp');
    const browserCache = path.join(dataDir, 'shared', 'ms-playwright');
    fs.mkdirSync(browserCache, { recursive: true });
    try {
      fs.chmodSync(browserCache, 0o1777);
    } catch { /* ignore */ }
    return { home: userDir, tmp: tmpDir, browserCache };
  };

  const buildChildEnv = (uidClass, uid, gid, dirs, requestEnv) => {
    const clean = {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      ...DEFAULT_MIRRORS,
      ...dirs.browserEnv,
      HOME: dirs.home,
      TMPDIR: dirs.tmp,
      npm_config_cache: path.join(dirs.home, '.npm'),
      UV_CACHE_DIR: path.join(dirs.home, '.cache/uv'),
      PIP_CACHE_DIR: path.join(dirs.home, '.cache/pip'),
      XDG_CACHE_HOME: path.join(dirs.home, '.cache'),
      PLAYWRIGHT_BROWSERS_PATH: dirs.browserCache,
    };
    if (requestEnv && typeof requestEnv === 'object') {
      for (const [k, v] of Object.entries(requestEnv)) {
        if (typeof k === 'string' && k.length > 0 && k.length < 256 && typeof v === 'string') {
          if (['HOME', 'TMPDIR', 'USER', 'LOGNAME'].includes(k)) continue;
          clean[k] = v;
        }
      }
    }
    clean.HOME = dirs.home;
    clean.TMPDIR = dirs.tmp;
    clean.USER = `u${uid}`;
    clean.LOGNAME = `u${uid}`;
    return clean;
  };

  const writeFrame = (proc, obj) => {
    const line = JSON.stringify(obj) + '\n';
    for (const res of proc.streams) {
      try {
        const ok = res.write(line);
        if (!ok) {
          proc.blockedStreams.add(res);
          res.once('drain', () => {
            proc.blockedStreams.delete(res);
            if (proc.blockedStreams.size === 0) {
              try { proc.child.stdout?.resume(); proc.child.stderr?.resume(); } catch { /* ignore */ }
            }
          });
        }
      } catch { /* ignore */ }
    }
    if (proc.streams.size === 0 && !proc.exited) {
      proc.backlog.push(line);
      let total = 0;
      for (const l of proc.backlog) total += l.length;
      if (total > 4 * 1024 * 1024) {
        // Backlog overflow while nobody is reading: kill to avoid memory bloat.
        killProcessTree(proc, true);
      }
    }
    if (proc.blockedStreams.size > 0) {
      try { proc.child.stdout?.pause(); proc.child.stderr?.pause(); } catch { /* ignore */ }
    }
  };

  const killProcessTree = (proc, immediateSigkill = false) => {
    if (proc.killScheduled || proc.exited) return;
    proc.killScheduled = true;
    try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* ignore */ }
    try { process.kill(proc.pid, 'SIGTERM'); } catch { /* ignore */ }
    const delay = immediateSigkill ? 100 : 3000;
    const timer = setTimeout(() => {
      if (!proc.exited) {
        try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* ignore */ }
        try { process.kill(proc.pid, 'SIGKILL'); } catch { /* ignore */ }
      }
    }, delay);
    timer.unref?.();
  };

  const endProcessStreams = (proc) => {
    for (const res of proc.streams) {
      try { res.end(); } catch { /* ignore */ }
    }
    proc.streams.clear();
    proc.blockedStreams.clear();
  };

  const scheduleOrphanCleanup = (proc) => {
    if (proc.exited || proc.streams.size > 0 || proc.disconnectTimer) return;
    proc.disconnectTimer = setTimeout(() => {
      proc.disconnectTimer = undefined;
      if (!proc.exited && proc.streams.size === 0) {
        killProcessTree(proc);
      }
    }, disconnectGraceMs);
    proc.disconnectTimer.unref?.();
  };

  const spawnOne = (body) => {
    if (draining) {
      throw Object.assign(new Error('agent is draining'), { statusCode: 503, code: 'draining' });
    }
    if (activeProcesses() >= maxProcesses) {
      throw Object.assign(new Error('agent capacity reached'), { statusCode: 503, code: 'no_capacity' });
    }
    const command = typeof body?.command === 'string' ? body.command.trim() : '';
    if (!command) throw Object.assign(new Error('command is required'), { statusCode: 400 });
    const args = Array.isArray(body.args) ? body.args.map(String).slice(0, 500) : [];
    if (args.some((a) => a.length > 65536)) {
      throw Object.assign(new Error('argument too long'), { statusCode: 400 });
    }
    const uidClass = body.uidClass === 'personal' ? 'personal' : 'shared';
    const principalHash = String(body.principalHash || 'default').slice(0, 128);
    const { uid, gid } = allocateUid(uidClass, principalHash);
    const dirs = prepareDirs(uidClass, uid, gid);
    const childEnv = buildChildEnv(uidClass, uid, gid, dirs, body.env);

    let cwd = dirs.home;
    if (typeof body.cwd === 'string' && body.cwd.startsWith('/')) {
      try {
        fs.accessSync(body.cwd, fs.constants.X_OK);
        cwd = body.cwd;
      } catch {
        throw Object.assign(new Error('cwd is not accessible'), { statusCode: 400 });
      }
    }

    let child;
    try {
      // libuv chdirs before setuid, and container root lacks CAP_DAC_OVERRIDE
      // for a 0700 foreign-owned home dir. Instead chdir inside the child AFTER
      // setuid (as target uid), then exec replaces shell in place (same pid/pgid).
      child = spawn(
        '/bin/sh',
        ['-c', 'cd -- "$1" && shift && exec "$@"', 'onehub-launcher', cwd, command, ...args],
        {
          ...(isRootUser() ? { uid, gid } : {}),
          env: childEnv,
          cwd: '/',
          detached: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
    } catch (err) {
      throw Object.assign(new Error(`spawn failed: ${err.message}`), { statusCode: 400 });
    }

    child.stdin.on('error', () => {});
    child.stdout.setMaxListeners(20);
    child.stderr.setMaxListeners(20);

    const processId = crypto.randomBytes(16).toString('hex');
    const proc = {
      id: processId,
      processKey: typeof body.processKey === 'string' ? body.processKey.slice(0, 200) : '',
      child,
      pid: child.pid,
      uid,
      gid,
      uidClass,
      principalHash,
      command,
      args,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      streams: new Set(),
      blockedStreams: new Set(),
      backlog: [],
      disconnectTimer: undefined,
      exited: false,
      killScheduled: false,
      exitSent: false,
      exitCode: -1,
    };

    child.stdout.on('data', (chunk) => {
      proc.lastActivityAt = Date.now();
      writeFrame(proc, { type: 'stdout', b64: chunk.toString('base64') });
    });
    child.stderr.on('data', (chunk) => {
      writeFrame(proc, { type: 'stderr', b64: chunk.toString('base64') });
    });

    const finish = () => {
      if (proc.exited) return;
      proc.exited = true;
      if (proc.disconnectTimer) clearTimeout(proc.disconnectTimer);
      liveHashByUid.delete(proc.uid);
      if (liveUidByHash.get(proc.principalHash) === proc.uid) {
        liveUidByHash.delete(proc.principalHash);
      }
      if (!proc.exitSent) {
        proc.exitSent = true;
        writeFrame(proc, { type: 'exit', code: proc.exitCode ?? -1 });
      }
      setTimeout(() => {
        endProcessStreams(proc);
        setTimeout(() => processes.delete(proc.id), 30_000).unref?.();
      }, 50).unref?.();
    };
    child.on('error', (err) => {
      console.error('[onehub-agent] spawn error', err?.code, err?.syscall, err?.path);
      writeFrame(proc, { type: 'spawn-error', message: String(err?.code || err?.message || 'spawn error'), syscall: String(err?.syscall || '') });
      proc.exitCode = -1;
      finish();
    });
    child.on('exit', (code) => {
      proc.exitCode = code === null ? -1 : code;
      finish();
    });

    processes.set(processId, proc);
    return proc;
  };

  const json = (res, status, body) => {
    const payload = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
    res.end(payload);
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;

      if (req.method === 'GET' && pathname === '/healthz') {
        return json(res, 200, { ok: true, draining, activeProcesses: activeProcesses() });
      }

      if (token && !safeEqual(req.headers.authorization || '', `Bearer ${token}`)) {
        return json(res, 401, { error: 'unauthorized' });
      }

      if (req.method === 'GET' && pathname === '/v1/processes') {
        const list = [];
        const now = Date.now();
        for (const p of processes.values()) {
          if (p.exited) continue;
          const sample = sampleProcessTree(p.pid);
          if (!p.lastCpuSample) {
            p.lastCpuSample = { ticks: sample.cpuTicks, at: now };
            p.lastCpuPct = 0;
          } else if (now - p.lastCpuSample.at >= 500) {
            const deltaSec = (now - p.lastCpuSample.at) / 1000;
            const deltaTicks = sample.cpuTicks - p.lastCpuSample.ticks;
            p.lastCpuPct = deltaTicks > 0 && deltaSec > 0
              ? Math.round((deltaTicks / 100 / deltaSec) * 10000) / 100
              : 0;
            p.lastCpuSample = { ticks: sample.cpuTicks, at: now };
          }
          const target = resolveRunnerTarget(p.command, p.args);
          const pkgFields = {};
          if (target) {
            if (!p.pkgVersionCache || p.pkgVersionCache.packageName !== target.packageName) {
              const found = probePackageVersion(target, sample);
              if (found) p.pkgVersionCache = { packageName: target.packageName, ...found };
            }
            if (p.pkgVersionCache?.version) {
              pkgFields.packageName = target.packageName;
              pkgFields.packageVersion = p.pkgVersionCache.version;
              pkgFields.packageVersionSource = p.pkgVersionCache.source;
            }
          }
          list.push({
            processId: p.id,
            processKey: p.processKey,
            pid: p.pid,
            uid: p.uid,
            uidClass: p.uidClass,
            rssMb: sample.rssMb,
            cpuPct: p.lastCpuPct || 0,
            pids: sample.pids,
            startedAt: p.createdAt,
            ...pkgFields,
          });
        }
        return json(res, 200, { processes: list });
      }

      if (req.method === 'POST' && pathname === '/v1/processes') {
        const raw = await readBody(req, MAX_JSON_BODY);
        let body;
        try { body = JSON.parse(raw.toString('utf8')); } catch {
          return json(res, 400, { error: 'invalid JSON body' });
        }
        try {
          const proc = spawnOne(body);
          return json(res, 201, { processId: proc.id, pid: proc.pid, uid: proc.uid });
        } catch (err) {
          return json(res, err.statusCode || 500, {
            error: err.message || 'spawn failed',
            ...(err.code ? { code: err.code } : {}),
          });
        }
      }

      const match = pathname.match(/^\/v1\/processes\/([a-f0-9]{32})(\/stream|\/stdin)?$/);
      if (!match) return json(res, 404, { error: 'not found' });
      const proc = processes.get(match[1]);
      if (!proc) return json(res, 404, { error: 'process not found' });
      const sub = match[2];

      if (req.method === 'GET' && sub === '/stream') {
        if (proc.exited) {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' });
        for (const line of proc.backlog) res.write(line);
        proc.backlog = [];
        const exitLine = JSON.stringify({ type: 'exit', code: proc.exitCode ?? -1 }) + '\n';
        res.end(exitLine);
        return;
      }
        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();
        if (proc.disconnectTimer) {
          clearTimeout(proc.disconnectTimer);
          proc.disconnectTimer = undefined;
        }
        if (proc.backlog.length > 0) {
          for (const line of proc.backlog) res.write(line);
          proc.backlog = [];
        }
        proc.streams.add(res);
        res.on('close', () => {
          proc.streams.delete(res);
          proc.blockedStreams.delete(res);
          scheduleOrphanCleanup(proc);
        });
        return;
      }

      if (req.method === 'POST' && sub === '/stdin') {
        if (proc.exited || proc.child.stdin.destroyed) {
          await readBody(req, 1024 * 1024).catch(() => {});
          return json(res, 410, { error: 'process stdin closed' });
        }
        const buf = await readBody(req, maxStdinQueue);
        try {
          proc.child.stdin.write(buf);
        } catch {
          return json(res, 410, { error: 'process stdin write failed' });
        }
        proc.lastActivityAt = Date.now();
        if (proc.child.stdin.writableLength > maxStdinQueue) {
          return json(res, 503, { error: 'stdin backpressure', code: 'backpressure' });
        }
        return json(res, 200, { ok: true });
      }

      if (req.method === 'DELETE' && sub === undefined) {
        killProcessTree(proc);
        return json(res, 200, { ok: true });
      }

      return json(res, 404, { error: 'not found' });
    } catch (err) {
      if (!res.headersSent) json(res, err.statusCode || 500, { error: err.message || 'internal error' });
      else try { res.end(); } catch { /* ignore */ }
    }
  });

  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 80_000;

  const pingTimer = setInterval(() => {
    for (const proc of processes.values()) {
      if (proc.streams.size > 0) writeFrame(proc, { type: 'ping' });
      else if (!proc.exited) scheduleOrphanCleanup(proc);
    }
  }, 15_000);
  pingTimer.unref?.();

  const stats = () => ({
    runnerId,
    activeProcesses: activeProcesses(),
    activePersonalProcesses: activePersonal(),
    capacityTotal: maxProcesses,
    healthy: true,
    draining,
    listenPort: server.listening && server.address() && typeof server.address() === 'object' ? server.address().port : port,
    agentVersion: '1',
  });

  let heartbeatTimer = null;
  let heartbeatStopped = false;
  const sendHeartbeat = async () => {
    if (!registerUrl || heartbeatStopped) return false;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const r = await fetch(registerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${registerToken}`,
        },
        body: JSON.stringify(stats()),
        signal: ctrl.signal,
      });
      const ok = r.ok;
      await r.text().catch(() => '');
      if (!ok) console.warn('[onehub-agent] heartbeat rejected with status', r.status);
      return ok;
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  };

  const startHeartbeatLoop = () => {
    if (!registerUrl) return;
    let delay = 1000;
    const loop = async () => {
      if (heartbeatStopped) return;
      const ok = await sendHeartbeat();
      delay = ok ? heartbeatIntervalMs : Math.min(delay * 2, 30_000);
      heartbeatTimer = setTimeout(loop, ok ? heartbeatIntervalMs : Math.min(delay, 30_000));
      heartbeatTimer.unref?.();
    };
    void loop();
  };

  const start = () =>
    new Promise((resolve) => {
      server.listen(port, '0.0.0.0', () => {
        startedAt = Date.now();
        startHeartbeatLoop();
        resolve(server.address());
      });
    });

  const close = async () => {
    heartbeatStopped = true;
    if (heartbeatTimer) clearTimeout(heartbeatTimer);
    clearInterval(pingTimer);
    for (const proc of processes.values()) killProcessTree(proc, true);
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { server.closeAllConnections?.(); } catch { /* ignore */ }
        resolve();
      }, 500);
      t.unref?.();
      server.close(() => {
        clearTimeout(t);
        resolve();
      });
      try { server.closeAllConnections?.(); } catch { /* ignore */ }
    });
  };

  const shutdown = async () => {
    if (draining && !server.listening) return;
    draining = true;
    await Promise.race([sendHeartbeat(), new Promise((r) => setTimeout(r, 2000))]);
    for (const proc of processes.values()) killProcessTree(proc);
    setTimeout(() => process.exit(0), 300).unref?.();
    setTimeout(() => process.exit(0), 20_000).unref?.();
  };

  return { server, start, close, stats, processes, shutdown, sendHeartbeat };
}

module.exports = { createAgent, processTreeRssMb };

if (require.main === module) {
  const agent = createAgent();
  process.on('SIGTERM', () => { void agent.shutdown(); });
  process.on('SIGINT', () => { void agent.shutdown(); });
  agent.start().then(
    (addr) => {
      process.stdout.write(`[onehub-agent] listening on ${addr.port}\n`);
    },
    (err) => {
      process.stderr.write(`[onehub-agent] failed to start: ${err.message}\n`);
      process.exit(1);
    },
  );
}
