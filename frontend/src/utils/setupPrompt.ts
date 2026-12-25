import {
  buildClientSnippetBlocks,
  ACCESS_TOKEN_PLACEHOLDER,
  type ClientSnippetId,
  type ClientSnippetTarget,
} from './mcpClientSnippets';

export type SetupAuthMode = 'bearer' | 'query' | 'oauth' | 'none';

export interface SetupTargetInput {
  name: string;
  url: string;
  type?: string;
}

export const buildSetupClientTarget = (
  input: SetupTargetInput,
  authMode: SetupAuthMode,
  token: string,
): ClientSnippetTarget => {
  const type = input.type === 'sse' ? 'sse' : 'streamable-http';
  if (authMode === 'query') return { name: input.name, type, url: `${input.url}?key=${token}` };
  if (authMode === 'oauth' || authMode === 'none') {
    return {
      name: input.name,
      type,
      url: input.url,
      ...(authMode === 'none'
        ? { headers: { Authorization: `Bearer ${ACCESS_TOKEN_PLACEHOLDER}` } }
        : {}),
    };
  }
  return {
    name: input.name,
    type,
    url: input.url,
    headers: { Authorization: `Bearer ${token}` },
  };
};

export const buildMergedSetupBlocks = (
  clientId: ClientSnippetId,
  inputs: SetupTargetInput[],
  authMode: SetupAuthMode,
  token: string,
): Array<{ kind: 'config' | 'command'; label: string; text: string }> => {
  const configTexts: string[] = [];
  const commandTexts: string[] = [];
  for (const input of inputs) {
    const blocks = buildClientSnippetBlocks(
      clientId,
      buildSetupClientTarget(input, authMode, token),
      { tokenPromptDescription: 'OneHub access token' },
    );
    for (const b of blocks) {
      if (b.kind === 'command') commandTexts.push(b.text);
      else if (b.kind === 'config') configTexts.push(b.text);
    }
  }

  const out: Array<{ kind: 'config' | 'command'; label: string; text: string }> = [];
  if (configTexts.length) {
    let text = configTexts[0];
    if (configTexts.length > 1) {
      if (clientId === 'codex') {
        text = configTexts.join('\n\n');
      } else if (clientId === 'generic-http') {
        const merged: Record<string, unknown> = {};
        inputs.forEach((input, i) => {
          try {
            merged[input.name] = JSON.parse(configTexts[i]);
          } catch {
            // skip unparseable entry
          }
        });
        text = JSON.stringify({ mcpServers: merged }, null, 2);
      } else {
        const merged: Record<string, unknown> = {};
        for (const t of configTexts) {
          try {
            const obj = JSON.parse(t) as Record<string, unknown>;
            for (const [k, v] of Object.entries(obj)) {
              if (k === 'inputs' && Array.isArray(v)) {
                const prev = Array.isArray(merged.inputs) ? (merged.inputs as Array<{ id?: string }>) : [];
                merged.inputs = [
                  ...prev,
                  ...(v as Array<{ id?: string }>).filter(
                    (nv) => !prev.some((pv) => pv?.id === nv?.id),
                  ),
                ];
              } else if (v && typeof v === 'object' && !Array.isArray(v)) {
                merged[k] = {
                  ...((merged[k] as Record<string, unknown>) || {}),
                  ...(v as Record<string, unknown>),
                };
              } else {
                merged[k] = v;
              }
            }
          } catch {
            // ignore malformed JSON snippet
          }
        }
        text = JSON.stringify(merged, null, 2);
      }
    }
    out.push({
      kind: 'config',
      label: inputs.length > 1 ? `合并配置片段（${inputs.length} 个 MCP）` : '配置文件片段',
      text,
    });
  }
  if (commandTexts.length) {
    out.push({
      kind: 'command',
      label: commandTexts.length > 1 ? `批量安装命令（${commandTexts.length} 条）` : '终端命令',
      text: commandTexts.join('\n'),
    });
  }
  return out;
};

export const getSetupDeeplink = (
  clientId: string,
  target: SetupTargetInput,
  authMode: SetupAuthMode,
  token: string,
): string | null => {
  const t = buildSetupClientTarget(target, authMode, token);
  const entry: Record<string, unknown> = { url: t.url };
  if (t.headers && Object.keys(t.headers).length) entry.headers = t.headers;
  if (clientId === 'cursor') {
    const json = JSON.stringify(entry);
    const b64 = btoa(unescape(encodeURIComponent(json)));
    return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(target.name)}&config=${encodeURIComponent(b64)}`;
  }
  if (clientId === 'vscode') {
    return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: target.name, type: 'http', ...entry }))}`;
  }
  return null;
};

export const CLIENT_FILE_HINTS: Record<string, string> = {
  'generic-mcp-servers': 'claude_desktop_config.json（mcpServers 字段）',
  'claude-code': '.mcp.json 或 ~/.claude.json（mcpServers 字段）',
  cursor: '.cursor/mcp.json（mcpServers 字段）',
  vscode: '.vscode/mcp.json（servers 字段）',
  codex: '~/.codex/config.toml（[mcp_servers.<name>]）',
  opencode: '~/.config/opencode/opencode.json（mcp 字段）',
  windsurf: '~/.codeium/windsurf/mcp_config.json',
  'cherry-studio': 'Cherry Studio 设置 > MCP 服务器 > JSON 导入',
  codebuddy: '~/.codebuddy/.mcp.json',
  qoder: 'Qoder 设置 > MCP > 手动添加',
  trae: 'TRAE 设置 > MCP > 手动添加',
  zcode: 'ZCode 设置 > MCP 服务器',
  workbuddy: '~/.workbuddy/mcp.json',
  'generic-http': '客户端自身服务器配置表（裸条目）',
};

export interface BuildPromptOptions {
  clientId: string;
  clientLabel: string;
  targets: SetupTargetInput[];
  authMode: SetupAuthMode;
  token: string;
  style: 'detailed' | 'brief';
  locale?: string;
}

export const buildAiInstallPrompt = (opts: BuildPromptOptions): string => {
  const hint = CLIENT_FILE_HINTS[opts.clientId] || '客户端对应的 MCP 配置文件';
  const isZh = !opts.locale || opts.locale.startsWith('zh');
  const isQuery = opts.authMode === 'query';
  const isOauth = opts.authMode === 'oauth';
  const isNone = opts.authMode === 'none';

  const lines = opts.targets.map((t, i) => {
    const url = isQuery ? `${t.url}?key=${opts.token}` : t.url;
    const authDesc = isOauth
      ? isZh
        ? 'OAuth 2.1 浏览器自动授权（配置中不要写死 Token，首次连接按客户端弹窗完成登录授权）'
        : 'OAuth 2.1 browser authorization (do not hardcode a token; complete browser consent on first connect)'
      : isQuery
        ? isZh
          ? 'URL 已包含 ?key= 访问令牌，无需再添加 Authorization 请求头'
          : 'Access token is carried in the URL ?key= query parameter; do not add an extra Authorization header'
        : isNone
          ? `Authorization: Bearer ${opts.token}（占位符，提示用户替换为自己的密钥）`
          : `HTTP header Authorization: Bearer ${opts.token}`;
    return isZh
      ? `${i + 1}. 名称 "${t.name}"\n   - 类型：Streamable HTTP\n   - URL：${url}\n   - 鉴权：${authDesc}`
      : `${i + 1}. Server name "${t.name}"\n   - Transport: Streamable HTTP\n   - URL: ${url}\n   - Auth: ${authDesc}`;
  });

  if (!isZh) {
    if (opts.style === 'brief') {
      return `Add ${opts.targets.length} MCP server(s) from OneHub to ${opts.clientLabel}:\n${lines.join('\n')}\nWrite to ${hint}; merge with existing mcpServers entries without removing other servers; then run tools/list to verify and report tool counts.`;
    }
    const previewToken =
      isNone || opts.authMode === 'oauth' ? '' : opts.token;
    const sampleUrl = opts.targets[0]?.url || '';
    const sampleSnippet =
      isQuery || isOauth || isNone
        ? JSON.stringify({ mcpServers: { [opts.targets[0]?.name || 'mcp']: { url: opts.targets[0] ? (isQuery ? `${sampleUrl}?key=${previewToken}` : sampleUrl) : '' } } }, null, 2)
        : JSON.stringify({ mcpServers: { [opts.targets[0]?.name || 'mcp']: { type: 'http', url: sampleUrl, headers: { Authorization: `Bearer ${previewToken}` } } } }, null, 2);
    return `Please add the following ${opts.targets.length} MCP server(s) to ${opts.clientLabel} and verify the connection:

[Servers]
${lines.join('\n')}

[Requirements]
1. Target file/format: ${hint}.
2. Merge, do NOT overwrite: keep all existing MCP servers in the config file; update only same-named entries.
3. Do not commit plaintext tokens to a public repository; keep JSON/TOML syntax valid.
4. Reference snippet shape (merge with existing entries rather than replacing them):
${sampleSnippet}

[Verification]
After saving, reload the MCP connection and call tools/list for each server. Report:
- Whether each server connected successfully;
- How many tools each server exposes (list up to 5 example tool names);
- Any failure reason (auth error, timeout, transport mismatch) and concrete next steps.`;
  }

  const previewToken = isNone || isOauth ? '' : opts.token;
  const sampleSnippet =
    isQuery || isOauth || isNone
      ? JSON.stringify({ mcpServers: { [opts.targets[0]?.name || 'mcp']: { type: 'http', url: isQuery ? `${opts.targets[0]?.url}?key=${previewToken}` : (opts.targets[0]?.url || '') } } }, null, 2)
      : JSON.stringify({ mcpServers: { [opts.targets[0]?.name || 'mcp']: { type: 'http', url: opts.targets[0]?.url || '', headers: { Authorization: `Bearer ${previewToken}` } } } }, null, 2);

  if (opts.style === 'brief') {
    return `请帮我在 ${opts.clientLabel} 中接入以下 ${opts.targets.length} 个 MCP 服务（走 OneHub 网关）并验证连通性：\n${lines.join('\n')}\n配置位置：${hint}；请与已有配置合并、不要删除或覆盖其它已有 MCP 服务器；完成后执行 tools/list 验证并告诉我每个服务可用的工具数量。`;
  }

  return `请帮我把以下 ${opts.targets.length} 个 MCP 服务接入到我的 ${opts.clientLabel} 客户端，并完成连接验证。

【接入服务列表（共 ${opts.targets.length} 个）】
${lines.join('\n')}

【配置写入要求】
1. 写入位置与格式：${hint}（顶层字段名请与当前客户端规范保持一致）。
2. 合并而非覆盖：配置文件中已有的其它 MCP 服务器必须完整保留；若存在同名条目则更新该条目，不要清空整个配置文件。
3. 安全要求：保持 JSON / TOML 语法有效；不要把明文 Token 提交到 git 仓库，必要时提醒我使用环境变量或客户端密钥变量。
4. 配置片段参考（合并时请保留已有服务器）：
${sampleSnippet}

【完成后自检】
配置保存后请重新加载 MCP 连接，并对每个服务执行一次 tools/list，然后逐个向我汇报：
- 服务是否握手成功；
- 分别暴露了多少个可用工具（列出前 5 个工具名）；
- 如果有服务连接失败，请给出具体错误原因（鉴权失败、超时、协议类型不匹配等）以及建议的修复步骤。`;
};
