import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Check,
  CheckCircle,
  Copy,
  Download,
  ExternalLink,
  Plus,
  Play,
  Shield,
  ShieldCheck,
  RefreshCw,
  Sparkles,
  Eye,
  Server as ServerIcon,
} from 'lucide-react';
import { apiGet, apiPost } from '@/utils/fetchInterceptor';
import type { ApiResponse } from '@/types';
import type { PersonalServerEndpointDto, PersonalSpaceDto, EndpointTestResult } from '@/types/space';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/ToggleGroup';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/AuthContext';
import { copyText } from '@/utils/clipboard';
import { useSpaceCopyTokens } from '@/hooks/useSpaceCopyTokens';
import {
  CLIENT_SNIPPET_PRESETS,
  ACCESS_TOKEN_PLACEHOLDER,
  type ClientSnippetId,
} from '@/utils/mcpClientSnippets';
import {
  buildMergedSetupBlocks,
  buildAiInstallPrompt,
  getSetupDeeplink,
  CLIENT_FILE_HINTS,
  type SetupAuthMode,
  type SetupTargetInput,
} from '@/utils/setupPrompt';

interface TargetOption {
  key: string;
  title: string;
  scopeLabel: string;
  path: string;
  input: SetupTargetInput;
  testBody: Record<string, unknown>;
}

const CLIENT_COLORS: Record<string, string> = {
  'claude-code': 'bg-orange-100 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300',
  cursor: 'bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300',
  vscode: 'bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
  codex: 'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-200',
};

const SetupPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const { auth } = useAuth();
  const navigate = useNavigate();
  const params = useParams<{ serverName?: string; ownerName?: string; groupSlug?: string; smartKey?: string }>();
  const [searchParams] = useSearchParams();

  const [space, setSpace] = useState<PersonalSpaceDto | null>(null);
  const [serverEps, setServerEps] = useState<PersonalServerEndpointDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string>('');

  const [step, setStep] = useState(1);
  const [clientId, setClientId] = useState<ClientSnippetId>('cursor');
  const [authMode, setAuthMode] = useState<SetupAuthMode>('bearer');
  const [selectedTokenId, setSelectedTokenId] = useState('');
  const [tokenPlain, setTokenPlain] = useState('');
  const [maskPreview, setMaskPreview] = useState(false);
  const [promptStyle, setPromptStyle] = useState<'detailed' | 'brief'>('detailed');
  const [promptTab, setPromptTab] = useState<'prompt' | 'cli' | 'file'>('prompt');
  const [extraNames, setExtraNames] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<EndpointTestResult | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const [spRes, epRes] = await Promise.all([
          apiGet<ApiResponse<PersonalSpaceDto>>('/me/space'),
          apiGet<ApiResponse<PersonalServerEndpointDto[]>>('/me/endpoints'),
        ]);
        if (active && spRes.success && spRes.data) setSpace(spRes.data);
        if (active && epRes.success && epRes.data) setServerEps(epRes.data);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const targetOptions = useMemo<TargetOption[]>(() => {
    if (!space) return [];
    const smartOrigin = space.defaultGroup.endpointUrl
      ? new URL(space.defaultGroup.endpointUrl).origin
      : window.location.origin;
    const smartUrl = `${smartOrigin}/mcp/smart/$smart`;
    const opts: TargetOption[] = [
      {
        key: 'group:' + space.defaultGroup.id,
        title: '默认聚合 (default)',
        scopeLabel: '默认个人聚合',
        path: space.defaultGroup.path,
        input: { name: 'default', url: space.defaultGroup.endpointUrl },
        testBody: { targetType: 'group', groupId: space.defaultGroup.id },
      },
      ...space.customGroups.map<TargetOption>((g) => ({
        key: 'group:' + g.id,
        title: g.title,
        scopeLabel: '自建分组聚合',
        path: g.path,
        input: { name: g.slug, url: g.endpointUrl },
        testBody: { targetType: 'group', groupId: g.id },
      })),
      {
        key: 'smart',
        title: '智能路由 ($smart)',
        scopeLabel: '智能语义路由',
        path: '/mcp/smart/$smart',
        input: { name: 'onehub-smart', url: smartUrl },
        testBody: { targetType: 'smart' },
      },
      ...serverEps.map<TargetOption>((ep) => ({
        key: 'single:' + ep.name,
        title: ep.displayName || ep.name,
        scopeLabel: '单服务器端点',
        path: ep.path,
        input: { name: ep.name, url: ep.endpointUrl },
        testBody: { targetType: 'single', name: ep.name },
      })),
    ];
    return opts;
  }, [space, serverEps]);

  const targetOption = useMemo<TargetOption | null>(() => {
    if (!targetOptions.length) return null;
    if (params.serverName) {
      const found = targetOptions.find((o) => o.key === `single:${params.serverName}`);
      if (found) return found;
    }
    if (params.groupSlug) {
      const found = targetOptions.find(
        (o) => o.path === `/mcp/group/${params.ownerName}/${params.groupSlug}` || (o.path.endsWith(`/${params.groupSlug}`) && o.path.startsWith('/mcp/group/')),
      );
      if (found) return found;
    }
    if (params.smartKey) return targetOptions.find((o) => o.key === 'smart') || null;
    const q = searchParams.get('target');
    if (q) {
      const found = targetOptions.find((o) => o.key === q || o.path === q);
      if (found) return found;
    }
    return targetOptions[0];
  }, [targetOptions, params.serverName, params.ownerName, params.groupSlug, params.smartKey, searchParams]);

  const tokenScope = useMemo(() => {
    if (targetOption && targetOption.key.startsWith('single:')) {
      return { mode: 'server' as const, serverName: targetOption.input.name };
    }
    return { mode: 'all' as const, label: targetOption?.input.name || 'endpoint' };
  }, [targetOption]);

  const { tokens, loadTokens, resolveToken, createTokenKey } = useSpaceCopyTokens(tokenScope);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await loadTokens();
        if (cancelled) return;
        if (!list.some((t) => t.id === selectedTokenId)) {
          setSelectedTokenId(list[0]?.id || '');
        }
      } catch {
        // non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tokenScope.mode, tokenScope.label, tokenScope.mode === 'server' ? tokenScope.serverName : '', loadTokens]);

  useEffect(() => {
    let cancelled = false;
    if (authMode === 'oauth') {
      setTokenPlain('');
      return;
    }
    if (!selectedTokenId) {
      setTokenPlain(ACCESS_TOKEN_PLACEHOLDER);
      return;
    }
    resolveToken(selectedTokenId)
      .then((tok) => {
        if (!cancelled) setTokenPlain(tok);
      })
      .catch(() => {
        if (!cancelled) setTokenPlain(ACCESS_TOKEN_PLACEHOLDER);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTokenId, authMode, resolveToken]);

  const targets = useMemo<SetupTargetInput[]>(() => {
    if (!targetOption) return [];
    const list: SetupTargetInput[] = [targetOption.input];
    for (const name of extraNames) {
      const ep = serverEps.find((e) => e.name === name);
      if (ep && !list.some((t) => t.name === ep.name)) {
        list.push({ name: ep.name, url: ep.endpointUrl });
      }
    }
    return list;
  }, [targetOption, extraNames, serverEps]);

  const effectiveToken = tokenPlain || ACCESS_TOKEN_PLACEHOLDER;
  const previewToken = maskPreview ? ACCESS_TOKEN_PLACEHOLDER : effectiveToken;
  const preset = CLIENT_SNIPPET_PRESETS.find((p) => p.id === clientId) || CLIENT_SNIPPET_PRESETS[0];
  const presetLabel = t(`clientConfig.clients.${preset.id}.label`);

  const promptText = useMemo(() => {
    if (!targetOption) return '';
    return buildAiInstallPrompt({
      clientId,
      clientLabel: presetLabel,
      targets,
      authMode,
      token: previewToken,
      style: promptStyle,
      locale: i18n.language || 'zh',
    });
  }, [targetOption, clientId, presetLabel, targets, authMode, previewToken, promptStyle, i18n.language]);

  const blocks = useMemo(() => {
    if (!targetOption) return [];
    return buildMergedSetupBlocks(clientId, targets, authMode, maskPreview ? ACCESS_TOKEN_PLACEHOLDER : effectiveToken);
  }, [targetOption, clientId, targets, authMode, maskPreview, effectiveToken]);

  const deeplink = useMemo(() => {
    if (!targetOption) return null;
    return getSetupDeeplink(clientId, targetOption.input, authMode, effectiveToken);
  }, [targetOption, clientId, authMode, effectiveToken]);

  const downloadSnippet = (text: string) => {
    const isToml = clientId === 'codex';
    const blob = new Blob([text], { type: isToml ? 'text/plain' : 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isToml ? 'mcp-config.toml' : 'mcp-config.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const runConnectionTest = async () => {
    if (!targetOption || testing) return;
    setTesting(true);
    try {
      const res = await apiPost<ApiResponse<EndpointTestResult>>('/me/endpoints/test', targetOption.testBody);
      if (!res.success || !res.data) throw new Error(res.message || '测试失败');
      setTestResult(res.data);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '测试请求失败', 'error');
    } finally {
      setTesting(false);
    }
  };

  const steps = [
    { n: 1, title: '选择客户端', sub: '14 种客户端格式' },
    { n: 2, title: '鉴权与令牌', sub: 'Bearer / ?key= / OAuth' },
    { n: 3, title: '生成接入配置', sub: 'AI 提示词 · 命令 · 片段' },
    { n: 4, title: '验证与可用能力', sub: '真实连通自检' },
  ];

  if (loading || !targetOption) {
    return <div className="py-16 text-center text-[var(--hub-ink-3)]">正在加载 Setup 向导…</div>;
  }

  const setupFullUrl = `${targetOption.input.url}/setup`;

  return (
    <div className="max-w-[1320px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <button type="button" className="hub-btn ghost" onClick={() => navigate(-1)}>
          <ArrowLeft size={14} /> 返回
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CheckCircle size={12} /> 已登录：{auth.user?.username}
          </span>
          <button
            type="button"
            className="hub-btn sm"
            onClick={() => {
              void copyText(setupFullUrl).then((ok) =>
                showToast(ok ? '已复制线上 /setup 向导地址' : t('common.copyFailed'), ok ? 'success' : 'error'),
              );
            }}
          >
            <Copy size={12} /> 复制 /setup 分享链接
          </button>
        </div>
      </div>

      <div className="hub-card p-5 mb-5 flex flex-wrap items-center justify-between gap-4" style={{ borderRadius: 18, background: 'linear-gradient(115deg, var(--hub-accent-soft), var(--hub-surface) 70%)' }}>
        <div className="flex items-center gap-3.5 min-w-0">
          <span className="w-12 h-12 rounded-2xl bg-[var(--hub-accent-soft)] text-[var(--hub-accent)] flex items-center justify-center flex-shrink-0">
            <ServerIcon size={22} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-[21px] font-bold tracking-tight m-0 text-[var(--hub-ink)]">{targetOption.title} · 客户端接入 Setup</h1>
              <span className="hub-tag">{targetOption.scopeLabel}</span>
            </div>
            <div className="hub-mono text-[12.5px] text-[var(--hub-ink-2)] mt-1.5 break-all">{targetOption.input.url}</div>
            <div className="flex flex-wrap items-center gap-2 mt-2 text-[11.5px] text-[var(--hub-ink-3)]">
              <span className="hub-tag hub-mono">Setup：{targetOption.path}/setup</span>
              <span className="hub-tag">登录可访问</span>
            </div>
          </div>
        </div>
        <div className="min-w-[240px]">
          <label htmlFor="setup-target-switch" className="block text-[12px] font-medium text-[var(--hub-ink-2)] mb-1.5">切换 Setup 目标（每个 MCP / 个人组）</label>
          <Select
            id="setup-target-switch"
            aria-label="切换 Setup 目标"
            value={targetOption.key}
            onChange={(v) => {
              const opt = targetOptions.find((o) => o.key === v);
              if (!opt) return;
              setExtraNames([]);
              setTestResult(null);
              navigate(`${opt.path}/setup`);
            }}
            options={targetOptions.map((o) => ({ value: o.key, label: `${o.title}（${o.path}）` }))}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-5 items-start">
        <div className="hub-card p-2.5 lg:sticky lg:top-[68px]" style={{ borderRadius: 16 }}>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-1 gap-1">
            {steps.map((s) => {
              const active = step === s.n;
              const done = step > s.n;
              return (
                <button
                  key={s.n}
                  type="button"
                  onClick={() => setStep(s.n)}
                  className={`flex items-center gap-2.5 text-left rounded-xl px-2.5 py-2.5 transition-colors ${
                    active ? 'bg-[var(--hub-accent-soft)] text-[var(--hub-accent)]' : 'text-[var(--hub-ink-2)] hover:bg-[var(--hub-surface-hover)]'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-[12px] font-semibold hub-mono flex-shrink-0 ${
                      active
                        ? 'bg-[var(--hub-accent)] text-white'
                        : done
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-[var(--hub-bg-2)] text-[var(--hub-ink-2)]'
                    }`}
                  >
                    {done ? <Check size={12} /> : s.n}
                  </span>
                  <span className="min-w-0 hidden lg:block">
                    <span className="block text-[12.5px] font-semibold">{s.title}</span>
                    <span className="block text-[10.5px] text-[var(--hub-ink-3)]">{s.sub}</span>
                  </span>
                  <span className="text-[12px] font-medium lg:hidden">{s.n}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 px-2.5 pt-2.5 pb-1 border-t border-[var(--hub-line-2)] hidden lg:block">
            <div className="hub-sect mb-1">线上访问地址</div>
            <div className="hub-mono text-[11px] text-[var(--hub-accent)] break-all leading-4">{setupFullUrl}</div>
          </div>
        </div>

        <div className="hub-card p-5 sm:p-6" style={{ borderRadius: 20 }}>
          {step === 1 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-[17px] font-semibold m-0">1. 选择要接入的客户端</h2>
                <span className="hub-tag text-[var(--hub-accent)]">{presetLabel}</span>
              </div>
              <p className="text-[13px] text-[var(--hub-ink-3)] mt-0 mb-4">支持全部 14 种格式。后续安装提示词、命令与配置片段都会按该客户端规范生成。</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                {CLIENT_SNIPPET_PRESETS.map((p) => {
                  const active = clientId === p.id;
                  const abbr = t(`clientConfig.clients.${p.id}.label`).replace(/[^A-Za-z一-龥]/g, '').slice(0, 2) || 'M';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setClientId(p.id)}
                      className={`relative text-left rounded-xl border p-3 transition-all ${
                        active
                          ? 'border-[var(--hub-accent)] bg-[var(--hub-accent-soft)] ring-2 ring-[var(--hub-accent)]/15'
                          : 'border-[var(--hub-line)] bg-[var(--hub-surface)] hover:border-[var(--hub-accent)]'
                      }`}
                    >
                      {active && <CheckCircle size={15} className="absolute top-2.5 right-2.5 text-[var(--hub-accent)]" />}
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-[12px] font-bold mb-2 ${CLIENT_COLORS[p.id] || 'bg-[var(--hub-bg-2)] text-[var(--hub-accent)]'}`}>
                        {abbr}
                      </span>
                      <div className={`text-[12.5px] font-semibold ${active ? 'text-[var(--hub-accent)]' : 'text-[var(--hub-ink)]'}`}>{t(`clientConfig.clients.${p.id}.label`)}</div>
                      <div className="text-[10.5px] text-[var(--hub-ink-3)] mt-1 truncate" title={CLIENT_FILE_HINTS[p.id]}>{CLIENT_FILE_HINTS[p.id]}</div>
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 px-3.5 py-2.5 rounded-xl bg-[var(--hub-accent-soft)] text-[12px] text-[var(--hub-ink-2)]">
                <b>格式说明：</b>{t(`clientConfig.clients.${preset.id}.hint`)}
              </div>

              <div className="mt-4">
                <label htmlFor="extra-mcp-select" className="block text-[12px] font-medium mb-1.5">（可选）追加合并其它单服务器，一次生成不互相覆盖的配置</label>
                <Select
                  id="extra-mcp-select"
                  aria-label="追加其它 MCP"
                  value=""
                  onChange={(v) => {
                    if (v && !extraNames.includes(v)) setExtraNames((prev) => [...prev, v]);
                  }}
                  options={[
                    { value: '', label: '＋ 追加另一台 MCP 一起接入…' },
                    ...serverEps.filter((e) => !targets.some((t) => t.name === e.name)).map((e) => ({ value: e.name, label: e.name })),
                  ]}
                />
                {extraNames.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {extraNames.map((n) => (
                      <span key={n} className="hub-tag bg-[var(--hub-accent-soft)] text-[var(--hub-accent)] border-0">
                        {n}
                        <button type="button" className="ms-1 inline-flex" aria-label={`移除 ${n}`} onClick={() => setExtraNames((prev) => prev.filter((x) => x !== n))}>×</button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 2 && (
            <div>
              <h2 className="text-[17px] font-semibold m-0 mb-1">2. 选择鉴权方式与访问令牌</h2>
              <p className="text-[13px] text-[var(--hub-ink-3)] mt-0 mb-4">目标地址：<span className="hub-mono text-[var(--hub-ink)] break-all">{targetOption.input.url}</span></p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
                {(
                  [
                    ['bearer', 'Bearer 请求头', 'Authorization: Bearer <token>', '推荐 · 密钥不出现在 URL 日志里'],
                    ['query', 'URL 带 ?key= 参数', '?key=<token>', '适合不支持自定义 Header 的客户端'],
                    ['oauth', '客户端 OAuth 自动授权', '免手填 Token，浏览器授权', 'Claude / ChatGPT 等远程客户端首选'],
                  ] as const
                ).map(([k, title, mono, desc]) => {
                  const active = authMode === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setAuthMode(k)}
                      className={`text-left rounded-xl border p-3.5 transition-all ${
                        active ? 'border-[var(--hub-accent)] bg-[var(--hub-accent-soft)]' : 'border-[var(--hub-line)] bg-[var(--hub-surface)] hover:border-[var(--hub-accent)]'
                      }`}
                    >
                      <div className="flex items-center justify-between"><b className="text-[13px]">{title}</b><Shield size={14} className="text-[var(--hub-accent)]" /></div>
                      <div className="hub-mono text-[11px] text-[var(--hub-accent)] mt-2 break-all">{mono}</div>
                      <div className="text-[11px] text-[var(--hub-ink-3)] mt-1.5 leading-4">{desc}</div>
                    </button>
                  );
                })}
              </div>
              {authMode !== 'oauth' && (
                <div>
                  <label htmlFor="setup-token-select" className="block text-[12px] font-medium mb-1.5">使用哪个访问 Key</label>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-[240px] flex-1 max-w-[420px]">
                      <Select
                        id="setup-token-select"
                        aria-label="选择访问 Key"
                        value={selectedTokenId}
                        onChange={setSelectedTokenId}
                        options={
                          tokens.length
                            ? tokens.map((tk) => ({ value: tk.id, label: `${tk.name}（${tk.maskedPrefix || '可用'}）` }))
                            : [{ value: '', label: '暂无可用 Key（点击下方新建）' }]
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="hub-btn"
                      onClick={async () => {
                        try {
                          const created = await createTokenKey();
                          await loadTokens();
                          setSelectedTokenId(created.id);
                          if (created.token) setTokenPlain(created.token);
                          showToast(`已新建 Key「${created.name}」并应用到 Setup`, 'success');
                        } catch (error) {
                          showToast(error instanceof Error ? error.message : '新建失败', 'error');
                        }
                      }}
                    >
                      <Plus size={13} /> 新建 Key
                    </button>
                    <button type="button" className="hub-btn ghost" onClick={() => setMaskPreview((m) => !m)}>
                      <Eye size={14} /> {maskPreview ? '显示预览 Token' : '遮蔽预览 Token'}
                    </button>
                  </div>
                  <div className="text-[12px] text-[var(--hub-ink-3)] mt-2 flex items-center gap-1.5">
                    <ShieldCheck size={13} className="text-emerald-600" />
                    复制时会自动写入真实 Token；遮蔽开关只影响页面预览。当前复制预览 Token：{tokenPlain ? tokenPlain.slice(0, 12) + '…' : '加载中…'}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h2 className="text-[17px] font-semibold m-0">3. 生成接入配置</h2>
                <span className="hub-tag">{presetLabel} · {authMode === 'bearer' ? 'Bearer' : authMode === 'query' ? '?key=' : authMode}</span>
              </div>
              <div className="hub-card inline-flex p-1 mb-4" style={{ borderRadius: 11 }}>
                {(
                  [
                    ['prompt', 'AI 安装提示词（推荐）'],
                    ['cli', '命令行 / 一键安装'],
                    ['file', '配置文件片段'],
                  ] as const
                ).map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setPromptTab(k)}
                    className={`px-3 h-7 rounded-lg text-[12px] font-medium ${promptTab === k ? 'bg-[var(--hub-accent)] text-white' : 'text-[var(--hub-ink-2)]'}`}
                  >
                    {l}
                  </button>
                ))}
              </div>

              {promptTab === 'prompt' && (
                <div>
                  <div className="mb-3 px-3.5 py-2.5 rounded-xl bg-[var(--hub-accent-soft)] text-[12.5px] text-[var(--hub-ink-2)] leading-5 flex items-start gap-2">
                    <Sparkles size={15} className="mt-0.5 text-[var(--hub-accent)] flex-shrink-0" />
                    <div>不用自己找配置文件、手动改 JSON。复制下面提示词，直接粘贴给 <b>{presetLabel}</b> 的 AI Agent 对话框，它会自动合并写入配置并运行 <span className="hub-mono">tools/list</span> 测试。</div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="hub-card inline-flex p-1" style={{ borderRadius: 10 }}>
                      <button type="button" onClick={() => setPromptStyle('detailed')} className={`px-3 h-6 rounded-md text-[12px] ${promptStyle === 'detailed' ? 'bg-[var(--hub-bg-2)] font-medium' : 'text-[var(--hub-ink-3)]'}`}>详细可靠版</button>
                      <button type="button" onClick={() => setPromptStyle('brief')} className={`px-3 h-6 rounded-md text-[12px] ${promptStyle === 'brief' ? 'bg-[var(--hub-bg-2)] font-medium' : 'text-[var(--hub-ink-3)]'}`}>简短速用版</button>
                    </div>
                    <button type="button" className="hub-btn ghost sm" onClick={() => setMaskPreview((m) => !m)}>
                      <Eye size={12} /> {maskPreview ? '预览真实 Token' : '预览遮蔽 Token'}
                    </button>
                  </div>
                  <div className="rounded-xl border border-[var(--hub-line)] overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--hub-bg-2)] text-[11.5px]">
                      <span className="text-[var(--hub-ink-2)]">提示词预览（{targets.map((t) => t.name).join(', ')}）</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="hub-btn sm"
                          onClick={() => {
                            const masked = buildAiInstallPrompt({ clientId, clientLabel: presetLabel, targets, authMode, token: ACCESS_TOKEN_PLACEHOLDER, style: promptStyle, locale: i18n.language });
                            void copyText(masked).then(() => showToast('已复制脱敏版提示词（Token 为占位符）', 'success'));
                          }}
                        >复制脱敏版</button>
                        <button
                          type="button"
                          className="hub-btn primary sm"
                          onClick={() => {
                            const full = buildAiInstallPrompt({ clientId, clientLabel: presetLabel, targets, authMode, token: effectiveToken, style: promptStyle, locale: i18n.language });
                            void copyText(full).then(() => showToast('已复制完整安装提示词（含真实 Token）', 'success'));
                          }}
                        >
                          <Copy size={12} /> 一键复制安装提示词
                        </button>
                      </div>
                    </div>
                    <pre className="m-0 p-4 text-[12.5px] leading-6 hub-mono bg-[var(--hub-surface)] text-[var(--hub-ink)] overflow-auto max-h-[380px] whitespace-pre-wrap break-words">{promptText}</pre>
                  </div>
                </div>
              )}

              {promptTab === 'cli' && (
                <div className="space-y-3">
                  {deeplink && (
                    <div className="rounded-xl border border-[var(--hub-accent)]/30 bg-[var(--hub-accent-soft)] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <b className="text-[13.5px]">一键唤起 {presetLabel} 安装</b>
                          <div className="text-[11.5px] text-[var(--hub-ink-2)] mt-1">浏览器会尝试调起本机客户端并弹出导入确认框（已包含当前鉴权配置）。</div>
                        </div>
                        <div className="flex gap-2">
                          <button type="button" className="hub-btn sm" onClick={() => void copyText(deeplink).then(() => showToast('Deeplink 链接已复制', 'success'))}>
                            复制链接
                          </button>
                          <a href={deeplink} className="hub-btn primary sm" onClick={() => showToast('已发送唤起请求，若已安装对应客户端将弹出确认框', 'success')}>
                            <ExternalLink size={12} /> 在 {presetLabel} 中安装
                          </a>
                        </div>
                      </div>
                    </div>
                  )}
                  {blocks.filter((b) => b.kind === 'command').map((b) => (
                    <div key={b.kind} className="rounded-xl border border-[var(--hub-line)] overflow-hidden">
                      <div className="flex items-center justify-between px-3 py-2 bg-[var(--hub-bg-2)] text-[12px]">
                        <span>{b.label}</span>
                        <button type="button" className="hub-btn primary sm" onClick={() => void copyText(buildMergedSetupBlocks(clientId, targets, authMode, effectiveToken).filter((x) => x.kind === 'command').map((x) => x.text).join('\n')).then(() => showToast(t('common.copySuccess'), 'success'))}>
                          <Copy size={12} /> 复制命令
                        </button>
                      </div>
                      <pre className="m-0 p-4 text-[12px] hub-mono bg-[var(--hub-surface)] overflow-auto whitespace-pre-wrap break-all">{b.text}</pre>
                    </div>
                  ))}
                  {!blocks.some((b) => b.kind === 'command') && (
                    <div className="px-4 py-3 rounded-xl bg-[var(--hub-bg-2)] text-[12.5px] text-[var(--hub-ink-2)]">
                      「{presetLabel}」没有官方一键命令行，推荐使用「AI 安装提示词」自动写入，或切到「配置文件片段」。
                    </div>
                  )}
                </div>
              )}

              {promptTab === 'file' && (
                <div>
                  <div className="text-[12px] text-[var(--hub-ink-3)] mb-3">写入位置：<b>{CLIENT_FILE_HINTS[clientId]}</b>（合并已有内容，不要覆盖其它服务器）</div>
                  {blocks.filter((b) => b.kind === 'config').map((b) => {
                    const rawBlocks = buildMergedSetupBlocks(clientId, targets, authMode, effectiveToken).filter((x) => x.kind === 'config');
                    return (
                      <div key={b.label} className="rounded-xl border border-[var(--hub-line)] overflow-hidden mb-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--hub-bg-2)] text-[12px]">
                          <span>{b.label}</span>
                          <div className="flex gap-1.5">
                            <button type="button" className="hub-btn sm" onClick={() => downloadSnippet(rawBlocks[0]?.text || b.text)}>
                              <Download size={12} /> 下载文件
                            </button>
                            <button type="button" className="hub-btn primary sm" onClick={() => void copyText(rawBlocks[0]?.text || b.text).then(() => showToast('配置片段已复制（含真实 Token）', 'success'))}>
                              <Copy size={12} /> 复制片段
                            </button>
                          </div>
                        </div>
                        <pre className="m-0 p-4 text-[12px] hub-mono bg-[var(--hub-surface)] overflow-auto max-h-[360px]">{b.text}</pre>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {step === 4 && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-[17px] font-semibold m-0">4. 连通性自检与可用能力</h2>
                <button type="button" className="hub-btn primary sm" onClick={() => void runConnectionTest()} disabled={testing}>
                  {testing ? <RefreshCw size={12} className="animate-spin" /> : <Play size={12} />}
                  {testing ? '正在测试…' : testResult ? '重新测试连接' : '运行连接测试'}
                </button>
              </div>
              {testResult ? (
                <div className="mb-4 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200 text-[12.5px] leading-6">
                  <b>{testResult.onlineServerCount > 0 ? '连接测试通过' : '未发现在线服务器'}</b> · 检测耗时 {testResult.latencyMs} ms · 在线服务器 {testResult.onlineServerCount}/{testResult.serverCount} · 当前可用工具 {testResult.toolsCount} 个
                </div>
              ) : (
                <div className="mb-4 px-4 py-5 rounded-xl bg-[var(--hub-bg-2)] text-center text-[12.5px] text-[var(--hub-ink-3)]">
                  点击「运行连接测试」在服务端检测目标内服务器状态与工具发现（基于实时运行时信息）。
                </div>
              )}
              {testResult && (
                <div className="mb-4 flex flex-wrap gap-1.5">
                  {testResult.serverStatuses.map((s) => (
                    <span key={s.name} className="hub-tag text-[11.5px]">
                      <span className={`w-1.5 h-1.5 rounded-full me-1.5 inline-block ${s.enabled && s.status === 'connected' ? 'bg-emerald-500' : 'bg-red-500'}`} />
                      {s.name} · {s.enabled ? s.status : '停用'}
                    </span>
                  ))}
                </div>
              )}
              {testResult && (
                <>
                  <div className="hub-sect mb-2">可用工具（{testResult.toolsCount}）</div>
                  <div className="flex flex-wrap gap-1.5 max-h-[200px] overflow-y-auto">
                    {testResult.sampleTools.map((tn) => <span key={tn} className="hub-tag hub-mono">{tn}</span>)}
                    {testResult.toolsCount > testResult.sampleTools.length && <span className="hub-tag text-[var(--hub-accent)]">+{testResult.toolsCount - testResult.sampleTools.length} 更多</span>}
                  </div>
                </>
              )}
              <div className="mt-5 space-y-2 text-[12px] text-[var(--hub-ink-2)] border-t border-[var(--hub-line-2)] pt-3">
                <div><b className="text-red-600 font-semibold hub-mono">401</b> · 令牌无效或被停用：回到第 2 步更换或新建 Key。</div>
                <div><b className="text-amber-600 font-semibold hub-mono">403</b> · 权限不足：检查可见性范围与令牌 Scope。</div>
                <div><b className="text-amber-600 font-semibold hub-mono">Timeout</b> · 服务器离线：联系管理员在「MCP注册」中检查进程状态。</div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between mt-6 pt-4 border-t border-[var(--hub-line-2)]">
            <button type="button" className="hub-btn" disabled={step <= 1} onClick={() => setStep((s) => Math.max(1, s - 1))}>
              <ChevronLeft size={14} /> 上一步
            </button>
            {step < 4 ? (
              <button type="button" className="hub-btn primary" onClick={() => setStep((s) => Math.min(4, s + 1))}>
                下一步 <ChevronRight size={14} />
              </button>
            ) : (
              <Link to="/mcp-aggregates" className="hub-btn primary">完成，返回 MCP聚合</Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SetupPage;
