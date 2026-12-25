export type PresetKind = 'header' | 'env' | 'arg';

export interface LocalizedText {
  zh: string;
  en: string;
}

export interface FormPresetItem {
  key?: string;
  value: string;
  visible?: boolean;
  desc: LocalizedText;
  badge?: LocalizedText;
  warn?: boolean;
}

export interface FormPresetGroup {
  group: LocalizedText;
  items: FormPresetItem[];
}

export const HEADER_PRESETS: FormPresetGroup[] = [
  {
    group: { zh: '认证', en: 'Authentication' },
    items: [
      {
        key: 'Authorization',
        value: 'Bearer ',
        visible: false,
        badge: { zh: '最常用', en: 'Most common' },
        desc: {
          zh: 'Bearer Token 认证；值以 "Bearer " 开头，后面接 token（请求头名必须是 Authorization）',
          en: 'Bearer token authentication; the value starts with "Bearer " followed by the token (header name must be Authorization)',
        },
      },
      {
        key: 'X-API-Key',
        value: '',
        visible: false,
        desc: {
          zh: '通用 API Key 请求头，许多 MCP 网关 / 托管服务使用',
          en: 'Common API Key header used by many MCP gateways and hosted services',
        },
      },
      {
        key: 'api-key',
        value: '',
        visible: false,
        desc: {
          zh: 'Azure OpenAI 等 Azure 服务的 API Key 请求头',
          en: 'API Key header used by Azure OpenAI and other Azure services',
        },
      },
      {
        key: 'Ocp-Apim-Subscription-Key',
        value: '',
        visible: false,
        desc: {
          zh: 'Azure API Management 订阅密钥',
          en: 'Azure API Management subscription key',
        },
      },
      {
        key: 'x-goog-api-key',
        value: '',
        visible: false,
        desc: {
          zh: 'Google / Gemini 接口密钥',
          en: 'Google / Gemini API key',
        },
      },
      {
        key: 'Cookie',
        value: '',
        visible: false,
        desc: {
          zh: '会话 Cookie；容易过期，通常不如 Token 稳定',
          en: 'Session cookie; expires easily and is usually less stable than a token',
        },
      },
    ],
  },
  {
    group: { zh: '来源与协议', en: 'Origin & protocol' },
    items: [
      {
        key: 'User-Agent',
        value: '',
        visible: true,
        desc: {
          zh: '客户端标识；部分网关 / WAF 白名单校验时需要',
          en: 'Client identifier; required by some gateway / WAF allowlists',
        },
      },
      {
        key: 'Origin',
        value: '',
        visible: true,
        desc: {
          zh: '来源域名；少数公开服务做来源校验时需要',
          en: 'Origin host; required by a few public services for origin checks',
        },
      },
      {
        key: 'Referer',
        value: '',
        visible: true,
        desc: {
          zh: '来源页面；个别站点要求',
          en: 'Referrer page; required by some sites',
        },
      },
      {
        key: 'Accept',
        value: 'application/json, text/event-stream',
        visible: true,
        badge: { zh: '通常无需手填', en: 'Usually automatic' },
        warn: true,
        desc: {
          zh: 'MCP Streamable HTTP 协议要求，Hub 的 SDK 通常会自动设置',
          en: 'Required by MCP Streamable HTTP; the Hub SDK usually sets it automatically',
        },
      },
    ],
  },
];

export const ENV_PRESETS: FormPresetGroup[] = [
  {
    group: { zh: '网络与运行环境', en: 'Network & runtime' },
    items: [
      {
        key: 'HTTP_PROXY',
        value: '',
        visible: false,
        desc: {
          zh: 'HTTP 代理地址，例如 http://127.0.0.1:7890',
          en: 'HTTP proxy URL, e.g. http://127.0.0.1:7890',
        },
      },
      {
        key: 'HTTPS_PROXY',
        value: '',
        visible: false,
        desc: { zh: 'HTTPS 代理地址', en: 'HTTPS proxy URL' },
      },
      {
        key: 'NO_PROXY',
        value: 'localhost,127.0.0.1',
        visible: true,
        desc: {
          zh: '不走代理的地址列表',
          en: 'Hosts that should bypass the proxy',
        },
      },
      {
        key: 'TZ',
        value: 'Asia/Shanghai',
        visible: true,
        desc: { zh: '进程时区', en: 'Process timezone' },
      },
      {
        key: 'LANG',
        value: 'C.UTF-8',
        visible: true,
        desc: { zh: '语言与字符编码', en: 'Locale and character encoding' },
      },
      {
        key: 'NODE_OPTIONS',
        value: '--max-old-space-size=512',
        visible: true,
        desc: {
          zh: 'Node.js 运行参数（限制堆内存）',
          en: 'Node.js runtime options (e.g. limit heap memory)',
        },
      },
      {
        key: 'PYTHONUNBUFFERED',
        value: '1',
        visible: true,
        desc: {
          zh: 'Python 日志实时输出',
          en: 'Flush Python output/logs immediately',
        },
      },
      {
        key: 'NPM_CONFIG_REGISTRY',
        value: 'https://registry.npmmirror.com',
        visible: true,
        desc: {
          zh: 'npm 镜像源（国内网络加速）',
          en: 'npm registry mirror (faster in some regions)',
        },
      },
      {
        key: 'UV_INDEX_URL',
        value: 'https://pypi.tuna.tsinghua.edu.cn/simple',
        visible: true,
        desc: {
          zh: 'uv / pip 的 Python 包镜像源',
          en: 'Python package index mirror for uv / pip',
        },
      },
    ],
  },
  {
    group: { zh: '搜索与模型服务凭据', en: 'Search & model credentials' },
    items: [
      { key: 'BRAVE_API_KEY', value: '', visible: false, desc: { zh: 'Brave Search MCP', en: 'Brave Search MCP' } },
      { key: 'EXA_API_KEY', value: '', visible: false, desc: { zh: 'Exa 搜索 MCP', en: 'Exa search MCP' } },
      { key: 'TAVILY_API_KEY', value: '', visible: false, desc: { zh: 'Tavily 搜索 MCP', en: 'Tavily search MCP' } },
      { key: 'SERPAPI_API_KEY', value: '', visible: false, desc: { zh: 'SerpAPI 搜索服务', en: 'SerpAPI search service' } },
      { key: 'OPENAI_API_KEY', value: '', visible: false, desc: { zh: 'OpenAI 及其生态服务', en: 'OpenAI and related services' } },
      { key: 'ANTHROPIC_API_KEY', value: '', visible: false, desc: { zh: 'Anthropic / Claude 相关服务', en: 'Anthropic / Claude related services' } },
      { key: 'GEMINI_API_KEY', value: '', visible: false, desc: { zh: 'Google Gemini 服务', en: 'Google Gemini services' } },
      {
        key: 'GOOGLE_API_KEY',
        value: '',
        visible: false,
        desc: {
          zh: 'Google API 服务（部分服务用它而不是 GEMINI_API_KEY）',
          en: 'Google API services (some use this instead of GEMINI_API_KEY)',
        },
      },
      { key: 'OPENROUTER_API_KEY', value: '', visible: false, desc: { zh: 'OpenRouter 模型网关', en: 'OpenRouter model gateway' } },
      { key: 'DEEPSEEK_API_KEY', value: '', visible: false, desc: { zh: 'DeepSeek 服务', en: 'DeepSeek services' } },
      { key: 'CONTEXT7_API_KEY', value: '', visible: false, desc: { zh: 'Context7（可选，提高配额）', en: 'Context7 (optional, raises quota)' } },
    ],
  },
  {
    group: { zh: '平台与数据库', en: 'Platforms & databases' },
    items: [
      { key: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: '', visible: false, desc: { zh: 'GitHub MCP Server', en: 'GitHub MCP Server' } },
      { key: 'GITLAB_PERSONAL_ACCESS_TOKEN', value: '', visible: false, desc: { zh: 'GitLab MCP Server', en: 'GitLab MCP Server' } },
      { key: 'NOTION_API_TOKEN', value: '', visible: false, desc: { zh: 'Notion MCP Server', en: 'Notion MCP Server' } },
      { key: 'SLACK_BOT_TOKEN', value: '', visible: false, desc: { zh: 'Slack MCP Server（Bot Token）', en: 'Slack MCP Server (bot token)' } },
      { key: 'SLACK_TEAM_ID', value: '', visible: true, desc: { zh: 'Slack MCP Server（Team ID，非密钥）', en: 'Slack MCP Server (team ID, not a secret)' } },
      {
        key: 'DATABASE_URL',
        value: '',
        visible: false,
        desc: {
          zh: 'PostgreSQL / MySQL 等数据库连接串（Postgres 常用）',
          en: 'Database connection string for PostgreSQL / MySQL etc.',
        },
      },
      {
        key: 'POSTGRES_CONNECTION_STRING',
        value: '',
        visible: false,
        desc: {
          zh: '部分 Postgres MCP 使用的连接串变量名',
          en: 'Connection string variable name used by some Postgres MCP servers',
        },
      },
      { key: 'REDIS_URL', value: '', visible: false, desc: { zh: 'Redis 连接串', en: 'Redis connection URL' } },
    ],
  },
];

export const ARG_PRESETS: FormPresetGroup[] = [
  {
    group: { zh: '常用参数', en: 'Common arguments' },
    items: [
      {
        value: '-y',
        desc: {
          zh: 'npx 自动确认安装（避免交互确认卡住）',
          en: 'Auto-confirm npx install (avoids interactive prompt hanging)',
        },
      },
      { value: '--yes', desc: { zh: 'uvx 等 CLI 自动确认', en: 'Auto-confirm for uvx and similar CLIs' } },
      {
        value: '--transport stdio',
        desc: {
          zh: '显式指定 stdio 传输模式（部分服务需要）',
          en: 'Explicitly select stdio transport (required by some servers)',
        },
      },
      { value: '--stdio', desc: { zh: '部分服务的 stdio 启动开关', en: 'stdio switch used by some servers' } },
      { value: '--verbose', desc: { zh: '输出详细日志，便于排查连接问题', en: 'Verbose logging to help troubleshoot connections' } },
    ],
  },
];

export const getPresetGroups = (kind: PresetKind): FormPresetGroup[] => {
  if (kind === 'header') return HEADER_PRESETS;
  if (kind === 'env') return ENV_PRESETS;
  return ARG_PRESETS;
};

export const pickLocalized = (
  text: LocalizedText | undefined,
  language: string | undefined,
): string => {
  if (!text) return '';
  return language?.toLowerCase().startsWith('zh') ? text.zh : text.en;
};
