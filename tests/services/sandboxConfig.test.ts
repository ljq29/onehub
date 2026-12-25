import {
  GENERAL_NETWORK_NAME,
  buildSandboxSpec,
  registerPoolAvailabilityProvider,
  resolveEffectiveRuntimeMode,
  resolveSandboxDecision,
  resolveSandboxSettings,
  sandboxAgentToken,
  sandboxAuthToken,
  sandboxSlug,
  shouldRunInSandbox,
  type SandboxSettings,
} from '../../src/services/sandbox/sandboxConfig.js';
import { parseDockerEndpoint } from '../../src/services/sandbox/dockerClient.js';
import type { ServerConfig } from '../../src/types/index.js';

const baseSettings: SandboxSettings = {
  enabled: true,
  dockerHost: 'unix:///var/run/onehub-dind/docker.sock',
  image: 'ghcr.io/ljq29/onehub-sandbox:latest',
  host: 'onehub-dind',
  defaultMemoryMb: 512,
  defaultCpus: 1,
  pidsLimit: 256,
  defaultEnabled: false,
  startTimeoutMs: 20000,
  maxMemoryMb: 0,
  defaultMode: 'general',
  fallbackToLocalOnPoolOffline: true,
  useMcpProxyFallback: false,
};

const baseConfig: ServerConfig = {
  type: 'stdio',
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-time'],
  env: { TZ: 'Asia/Shanghai' },
};

describe('sandbox config unified runtime modes', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    registerPoolAvailabilityProvider(null);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    registerPoolAvailabilityProvider(null);
  });

  it('resolves settings and parses docker endpoints', () => {
    delete process.env.MCP_SANDBOX_ENABLED;
    expect(parseDockerEndpoint('unix:///run/dind/docker.sock')).toEqual({
      socketPath: '/run/dind/docker.sock',
    });
    expect(parseDockerEndpoint('tcp://onehub-dind:2375')).toEqual({
      host: 'onehub-dind',
      port: 2375,
      protocol: 'http:',
    });
  });

  it('keeps explicit per-server mode above global default', () => {
    expect(resolveSandboxDecision({ ...baseConfig, sandbox: false }, baseSettings)).toEqual({
      enabled: false,
      mode: 'local',
      reason: 'config-disabled',
    });
    expect(
      resolveSandboxDecision({ ...baseConfig, sandbox: true }, { ...baseSettings, defaultMode: 'local' }),
    ).toMatchObject({ enabled: true, profile: 'sandbox', useAgent: true });
    expect(
      resolveSandboxDecision(baseConfig, { ...baseSettings, defaultMode: 'general' }),
    ).toMatchObject({ enabled: true, profile: 'general', mode: 'general', useAgent: true });
  });

  it('supports credentialTemplate in container modes and keeps safety fallbacks', () => {
    const credConfig: ServerConfig = {
      ...baseConfig,
      credentialTemplate: [{ env: 'API_KEY', target: 'env' } as any],
    };
    for (const profile of ['sandbox', 'general'] as const) {
      const cfg = { ...credConfig, sandbox: { profile } };
      const decision = resolveSandboxDecision(cfg, baseSettings);
      expect(decision.enabled).toBe(true);
      if (decision.enabled) {
        expect(decision.mode).toBe(profile);
        expect(decision.useAgent).toBe(true);
      }
      expect(resolveEffectiveRuntimeMode(cfg, baseSettings)).toBe(profile);
    }

    for (const extra of [
      { staging: { adapter: 'ssh' } },
      { proxy: { command: 'proxychains4' } },
      { requiresStdioOwnerGrant: true },
    ]) {
      const d = resolveSandboxDecision({ ...baseConfig, sandbox: true, ...extra } as ServerConfig, baseSettings);
      expect(d.enabled).toBe(false);
      expect(d.mode).toBe('local');
      expect(d.fallback).toBeTruthy();
    }

    // perSessionClient is supported by the unified agent (process-per-transport)
    expect(
      resolveSandboxDecision({ ...baseConfig, sandbox: { profile: 'general' }, perSessionClient: true }, baseSettings).enabled,
    ).toBe(true);
  });

  it('applies shared pool dual-3-mode rules and offline fallback switch', () => {
    const shared: ServerConfig = { ...baseConfig, sandbox: { profile: 'shared' } };
    delete process.env.MCP_GENERAL_SANDBOX;

    const unconfigured = resolveSandboxDecision(shared, baseSettings);
    expect(unconfigured).toMatchObject({
      enabled: false,
      mode: 'local',
      reason: 'pool-unconfigured',
      fallback: 'pool-unconfigured',
    });

    process.env.MCP_GENERAL_SANDBOX = 'true';
    // Configured in stack but no healthy pool online yet
    expect(resolveSandboxDecision(shared, baseSettings)).toMatchObject({
      enabled: false,
      mode: 'local',
      reason: 'pool-offline',
    });
    expect(
      resolveSandboxDecision(shared, { ...baseSettings, fallbackToLocalOnPoolOffline: false }),
    ).toMatchObject({ enabled: false, mode: 'shared', reason: 'pool-offline-strict' });

    registerPoolAvailabilityProvider(() => true);
    expect(resolveSandboxDecision(shared, baseSettings)).toMatchObject({
      enabled: true,
      profile: 'shared',
      mode: 'shared',
      useAgent: true,
    });
    expect(shouldRunInSandbox(shared, baseSettings)).toBe(true);
  });

  it('builds an agent container spec without personal secrets in container env', () => {
    const spec = buildSandboxSpec(
      'fetch',
      { ...baseConfig, sandbox: { profile: 'general' } },
      baseSettings,
      { NPM_TOKEN: 'super-secret-value', TZ: 'UTC' },
    );
    const cfg = spec.createConfig as any;
    expect(spec.useAgent).toBe(true);
    expect(spec.containerName).toBe(`onehub-general-${sandboxSlug('fetch')}`);
    expect(spec.networkName).toBe(GENERAL_NETWORK_NAME);
    expect(cfg.User).toBe('0:0');
    expect(cfg.Cmd).toBeUndefined();
    expect(cfg.Entrypoint).toEqual(['/usr/bin/tini', '--', 'node', '/opt/onehub-agent/agent.cjs']);
    expect(cfg.HostConfig.CapDrop).toEqual(['ALL']);
    expect(cfg.HostConfig.CapAdd).toEqual(['CHOWN', 'KILL', 'SETUID', 'SETGID']);
    expect(cfg.HostConfig.SecurityOpt).toEqual(['no-new-privileges:true']);
    expect(cfg.HostConfig.ReadonlyRootfs).toBe(false);
    expect(cfg.HostConfig.Tmpfs).toBeUndefined();
    expect(cfg.Mounts ?? cfg.HostConfig.Mounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ Target: '/home/mcp' }),
        expect.objectContaining({ Target: '/data' }),
      ]),
    );
    expect(cfg.HostConfig.Mounts).toHaveLength(2);
    expect(cfg.Env).toEqual(expect.arrayContaining([`AGENT_TOKEN=${sandboxAgentToken('fetch')}`]));
    expect(cfg.Env.join('\n')).not.toContain('super-secret-value');
    expect(cfg.Env.join('\n')).not.toContain('NPM_TOKEN');
    expect(spec.networkLabels).not.toHaveProperty('onehub.server');
    expect(spec.dataVolumeLabels).toMatchObject({ 'onehub.kind': 'data', 'onehub.server': 'fetch' });
  });

  it('builds strict isolated sandbox filesystem settings in agent mode', () => {
    const spec = buildSandboxSpec('fetch', { ...baseConfig, sandbox: true }, baseSettings);
    const cfg = spec.createConfig as any;
    expect(cfg.HostConfig.ReadonlyRootfs).toBe(true);
    expect(cfg.HostConfig.Tmpfs['/tmp']).toContain('noexec');
    expect(spec.networkName).toMatch(/^onehub-sb-/);
  });

  it('keeps legacy mcp-proxy spec available for emergency fallback (non-personal only)', () => {
    const mcpSettings: SandboxSettings = { ...baseSettings, useMcpProxyFallback: true };
    const spec = buildSandboxSpec('fetch', { ...baseConfig, sandbox: true }, mcpSettings, {
      npm_config_registry: 'https://registry.example.test',
    });
    expect(spec.useAgent).toBe(false);
    const cfg = spec.createConfig as any;
    expect(cfg.User).toBe('1000:1000');
    expect(cfg.Cmd).toContain('streamablehttp');
    expect(cfg.Env).toContain('npm_config_registry=https://registry.example.test');
    expect(cfg.HostConfig.CapAdd).toBeUndefined();

    // Personal credential templates never use mcp-proxy even if env fallback is set
    const personal = buildSandboxSpec(
      'fetch',
      { ...baseConfig, sandbox: true, credentialTemplate: [{ env: 'X', target: 'env' } as any] },
      mcpSettings,
    );
    expect(personal.useAgent).toBe(true);
  });

  it('agent configHash tracks structural settings but not per-process env/args', () => {
    const base = buildSandboxSpec('fetch', { ...baseConfig, sandbox: true }, baseSettings);
    const envChanged = buildSandboxSpec('fetch', { ...baseConfig, env: { A: '1' }, args: ['other'] }, baseSettings);
    const memChanged = buildSandboxSpec('fetch', { ...baseConfig, sandbox: { memoryMb: 1024 } }, baseSettings);
    const profileChanged = buildSandboxSpec('fetch', { ...baseConfig, sandbox: { profile: 'general' } }, baseSettings);
    expect(envChanged.configHash).toBe(base.configHash);
    expect(memChanged.configHash).not.toBe(base.configHash);
    expect(profileChanged.configHash).not.toBe(base.configHash);
  });

  it('generates deterministic slugs and distinct tokens', () => {
    expect(sandboxSlug('fetch')).toBe(sandboxSlug('fetch'));
    expect(sandboxSlug('中文')).toMatch(/^server-[0-9a-f]{8}$/);
    expect(sandboxAuthToken('a')).not.toBe(sandboxAgentToken('a'));
  });
});
