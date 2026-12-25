import { parseSmartPasteInput } from '../../frontend/src/utils/smartPaste';

describe('parseSmartPasteInput', () => {
  it('parses mcpServers with Chinese server key and generates pinyin name', () => {
    const result = parseSmartPasteInput(`{
      "mcpServers": {
        "网页搜索": {
          "command": "npx",
          "args": ["-y", "forever-saint-liang-websearch"],
          "env": { "API_KEY": "secret" }
        }
      }
    }`);

    expect(result.repairedJson).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].displayName).toBe('网页搜索');
    expect(result.items[0].name).toBe('wang_ye_sou_suo');
    expect(result.items[0].config).toMatchObject({
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'forever-saint-liang-websearch'],
      env: { API_KEY: 'secret' },
    });
  });

  it('repairs JSONC comments, trailing commas and incomplete JSON', () => {
    const input = `{
      // 这是注释
      "mcpServers": {
        "web": {
          "command": "npx",
          "args": ["-y", /* inline */ "some-pkg"],
        },
    `;
    const result = parseSmartPasteInput(input);
    expect(result.repairedJson).toBe(true);
    expect(result.items[0].name).toBe('web');
    expect(result.items[0].config.args).toEqual(['-y', 'some-pkg']);
  });

  it('parses single server object and splits space-containing command', () => {
    const result = parseSmartPasteInput(
      '{"command":"npx -y some-mcp --flag","env":{"A":"1"},"displayName":"工具"}',
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0].displayName).toBe('工具');
    expect(result.items[0].config.command).toBe('npx');
    expect(result.items[0].config.args).toEqual(['-y', 'some-mcp', '--flag']);
    expect(result.items[0].config.env).toEqual({ A: '1' });
  });

  it('parses command line with leading env assignments', () => {
    const result = parseSmartPasteInput(
      'FOO=bar npx -y @playwright/mcp@latest --headless',
    );
    expect(result.items[0].name).toBe('playwright-mcp');
    expect(result.items[0].config.command).toBe('npx');
    expect(result.items[0].config.args).toEqual(['-y', '@playwright/mcp@latest', '--headless']);
    expect(result.items[0].config.env).toEqual({ FOO: 'bar' });
  });

  it('infers streamable-http from url and type http and keeps headers', () => {
    const result = parseSmartPasteInput(
      '{"name":"remote","type":"http","url":"https://example.com/mcp","headers":{"Authorization":"Bearer t"}}',
    );
    expect(result.items[0].name).toBe('remote');
    expect(result.items[0].config.type).toBe('streamable-http');
    expect(result.items[0].config.headers).toEqual({ Authorization: 'Bearer t' });
  });

  it('avoids colliding with existing server names', () => {
    const result = parseSmartPasteInput('npx -y playwright-mcp', ['playwright-mcp']);
    expect(result.items[0].name).not.toBe('playwright-mcp');
  });
});
