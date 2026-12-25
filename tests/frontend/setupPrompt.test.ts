import {
  buildMergedSetupBlocks,
  buildAiInstallPrompt,
  getSetupDeeplink,
} from '../../frontend/src/utils/setupPrompt';

const targets = [
  { name: 'playwright', url: 'https://onehub.example.com/mcp/single/playwright' },
  { name: 'fetch', url: 'https://onehub.example.com/mcp/single/fetch' },
];

describe('setupPrompt helpers', () => {
  it('merges multiple targets into a single mcpServers JSON without clobbering', () => {
    const blocks = buildMergedSetupBlocks('generic-mcp-servers', targets, 'bearer', 'tok123');
    expect(blocks).toHaveLength(1);
    const parsed = JSON.parse(blocks[0].text);
    expect(Object.keys(parsed.mcpServers).sort()).toEqual(['fetch', 'playwright']);
    expect(parsed.mcpServers.playwright.url).toBe(targets[0].url);
    expect(parsed.mcpServers.fetch.headers.Authorization).toBe('Bearer tok123');
  });

  it('handles query key mode and OAuth mode without Bearer headers', () => {
    const q = buildMergedSetupBlocks('generic-mcp-servers', [targets[0]], 'query', 'k9');
    expect(JSON.parse(q[0].text).mcpServers.playwright.url).toBe(targets[0].url + '?key=k9');

    const o = buildMergedSetupBlocks('generic-mcp-servers', [targets[0]], 'oauth', '');
    expect(JSON.parse(o[0].text).mcpServers.playwright.headers).toBeUndefined();
  });

  it('merges Codex TOML tables and multi-line Claude Code commands', () => {
    const toml = buildMergedSetupBlocks('codex', targets, 'bearer', 't');
    expect(toml[0].text.split('[mcp_servers.')).toHaveLength(3);
    const cmd = buildMergedSetupBlocks('claude-code', targets, 'bearer', 't');
    const cmdBlock = cmd.find((b) => b.kind === 'command');
    expect(cmdBlock?.text.split('\n')).toHaveLength(2);
  });

  it('generates Chinese and English install prompts embedding target URLs and verification', () => {
    const zh = buildAiInstallPrompt({
      clientId: 'cursor',
      clientLabel: 'Cursor',
      targets,
      authMode: 'bearer',
      token: 'secret-tok',
      style: 'detailed',
      locale: 'zh-CN',
    });
    expect(zh).toContain('Cursor');
    expect(zh).toContain('.cursor/mcp.json');
    expect(zh).toContain(targets[1].url);
    expect(zh).toContain('secret-tok');
    expect(zh).toContain('tools/list');

    const enBrief = buildAiInstallPrompt({
      clientId: 'vscode',
      clientLabel: 'VS Code',
      targets: [targets[0]],
      authMode: 'query',
      token: 'k1',
      style: 'brief',
      locale: 'en',
    });
    expect(enBrief).toContain('?key=k1');
    expect(enBrief).toContain('.vscode/mcp.json');
  });

  it('builds Cursor and VS Code deeplinks', () => {
    const cur = getSetupDeeplink('cursor', targets[0], 'bearer', 'tk');
    expect(cur?.startsWith('cursor://anysphere.cursor-deeplink/mcp/install?name=playwright')).toBe(true);
    const vs = getSetupDeeplink('vscode', targets[0], 'bearer', 'tk');
    expect(vs?.startsWith('vscode:mcp/install?')).toBe(true);
    expect(getSetupDeeplink('codex', targets[0], 'bearer', 'tk')).toBeNull();
  });
});
