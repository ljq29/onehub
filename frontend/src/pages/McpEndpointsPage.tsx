import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Zap,
  ChevronRight,
  Search,
  RefreshCw,
  Layers,
  Copy,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { apiGet, apiPut } from '@/utils/fetchInterceptor';
import type { ApiResponse } from '@/types';
import type { PersonalServerEndpointDto, PersonalSpaceDto } from '@/types/space';
import { Select } from '@/components/ui/Select';
import { Switch } from '@/components/ui/ToggleGroup';
import Pagination from '@/components/ui/Pagination';
import { EndpointShareCell } from '@/components/space/EndpointShareCell';
import { useToast } from '@/contexts/ToastContext';
import { copyText } from '@/utils/clipboard';

const PROTO_LABELS: Record<string, string> = {
  stdio: 'STDIO',
  'streamable-http': '流式 HTTP',
  sse: 'SSE',
  openapi: 'OpenAPI',
  graphql: 'GraphQL',
};

const ENDPOINT_TONES: Record<string, string> = {
  stdio: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300',
  'streamable-http': 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300',
  sse: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
  openapi: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300',
  graphql: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300',
};

export const serverStatusLabel = (status: string, enabled: boolean): string => {
  if (!enabled) return '服务器已停用';
  if (status === 'connected') return '服务器在线';
  if (status === 'oauth_required') return '待 OAuth 授权';
  if (status === 'connecting') return '连接中 / 重试';
  return '服务器离线';
};

const McpEndpointsPage: React.FC = () => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [items, setItems] = useState<PersonalServerEndpointDto[]>([]);
  const [space, setSpace] = useState<PersonalSpaceDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [protoFilter, setProtoFilter] = useState('');
  const [subFilter, setSubFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [busyNames, setBusyNames] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [epRes, spRes] = await Promise.all([
        apiGet<ApiResponse<PersonalServerEndpointDto[]>>('/me/endpoints'),
        apiGet<ApiResponse<PersonalSpaceDto>>('/me/space'),
      ]);
      if (!epRes.success || !spRes.success || !epRes.data || !spRes.data) {
        throw new Error(epRes.message || spRes.message || '加载失败');
      }
      setItems(epRes.data);
      setSpace(spRes.data);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: items.length };
    for (const it of items) counts[it.type || 'stdio'] = (counts[it.type || 'stdio'] || 0) + 1;
    return counts;
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (protoFilter && (it.type || 'stdio') !== protoFilter) return false;
      if (subFilter === 'subscribed' && !it.subscribed) return false;
      if (subFilter === 'unsubscribed' && it.subscribed) return false;
      if (
        q &&
        !(it.name + ' ' + (it.displayName || '') + ' ' + it.path + ' ' + it.tags.join(' '))
          .toLowerCase()
          .includes(q)
      )
        return false;
      return true;
    });
  }, [items, protoFilter, subFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * perPage, safePage * perPage);
  const subscribedCount = items.filter((i) => i.subscribed).length;

  const toggleSubscription = async (name: string, next: boolean) => {
    if (!space || busyNames.has(name)) return;
    const prevItems = items;
    const prevSpace = space;
    const nextSubs = new Set(space.subscriptions);
    if (next) nextSubs.add(name);
    else nextSubs.delete(name);
    const nextList = Array.from(nextSubs);
    setBusyNames((prev) => new Set(prev).add(name));
    setItems((list) => list.map((it) => (it.name === name ? { ...it, subscribed: next } : it)));
    setSpace({ ...space, subscriptions: nextList });
    try {
      const res = await apiPut<ApiResponse<PersonalSpaceDto>>('/me/subscriptions', {
        serverNames: nextList,
      });
      if (!res.success || !res.data) throw new Error(res.message || '保存失败');
      setSpace(res.data);
    } catch (error) {
      setItems(prevItems);
      setSpace(prevSpace);
      showToast(error instanceof Error ? error.message : '保存订阅失败', 'error');
    } finally {
      setBusyNames((prev) => {
        const s = new Set(prev);
        s.delete(name);
        return s;
      });
    }
  };

  const toggleExpand = (name: string) => {
    setExpanded((prev) => {
      const s = new Set(prev);
      if (s.has(name)) s.delete(name);
      else s.add(name);
      return s;
    });
  };

  const username = space?.username || '';

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="hub-h1">{t('mcpSpace.endpointsTitle', { defaultValue: 'MCP端点' })}</h1>
          <p className="hub-sub">
            {t('mcpSpace.endpointsDesc', {
              defaultValue: `单服务器接入地址（/mcp/single/…）。个人订阅开关决定它是否纳入你的默认聚合 /mcp/group/${username || '<user>'}/default。`,
              user: username || '<user>',
            })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="hub-btn" onClick={() => navigate('/mcp-aggregates')}>
            <Layers size={13} /> {t('mcpSpace.gotoAggregates', { defaultValue: '前往 MCP聚合' })}
          </button>
          <button type="button" className="hub-btn" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            {t('common.refresh', { defaultValue: '刷新' })}
          </button>
        </div>
      </div>

      <div className="hub-card px-4 py-3 mb-4 flex items-start gap-2.5" style={{ borderRadius: 12 }}>
        <ShieldCheck size={16} className="mt-0.5 flex-shrink-0 text-[var(--hub-accent)]" />
        <div className="text-[12.5px] leading-5 text-[var(--hub-ink-2)]">
          {t('mcpSpace.personalSwitchHint', {
            defaultValue: `个人订阅只修改你个人的订阅集，不会启动或停止全局服务器进程；管理员在此处开关也仅作用于其个人身份。全局进程启停请由管理员在「MCP注册」中操作。`,
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {[
          ['', '全部协议'],
          ['stdio', 'STDIO'],
          ['streamable-http', '流式 HTTP'],
          ['sse', 'SSE'],
          ['openapi', 'OpenAPI'],
          ['graphql', 'GraphQL'],
        ].map(([key, label]) => {
          const active = protoFilter === key;
          return (
            <button
              key={key || 'all'}
              type="button"
              onClick={() => {
                setProtoFilter(key);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 h-8 text-[12.5px] font-medium transition-colors border ${
                active
                  ? 'bg-[var(--hub-accent)] text-white border-[var(--hub-accent)]'
                  : 'bg-[var(--hub-surface)] text-[var(--hub-ink-2)] border-[var(--hub-line)] hover:border-[var(--hub-accent)]'
              }`}
            >
              {label}
              <span
                className={`hub-mono text-[11px] px-1.5 rounded-full ${
                  active ? 'bg-white/20 text-white' : 'bg-[var(--hub-bg-2)] text-[var(--hub-ink-3)]'
                }`}
              >
                {typeCounts[key || 'all'] || 0}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="hub-card flex items-center gap-2 px-2.5 flex-1 min-w-[180px] max-w-[340px] h-8">
          <Search size={13} className="text-[var(--hub-ink-3)]" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={t('mcpSpace.searchEndpointPlaceholder', { defaultValue: '搜索服务器名称、标签…' })}
            className="flex-1 bg-transparent outline-none text-[13px] text-[var(--hub-ink)]"
            aria-label="搜索服务器端点"
          />
        </div>
        <Select
          size="sm"
          value={subFilter}
          onChange={(v) => {
            setSubFilter(v);
            setPage(1);
          }}
          aria-label="订阅状态筛选"
          options={[
            { value: '', label: '全部订阅状态' },
            { value: 'subscribed', label: '已订阅' },
            { value: 'unsubscribed', label: '未订阅' },
          ]}
        />
        <span className="ms-auto hub-mono text-[12px] text-[var(--hub-ink-3)]">
          已订阅进默认聚合：{subscribedCount} 个
        </span>
      </div>

      {loadError ? (
        <div className="hub-card p-5 flex items-center gap-3 text-[var(--hub-err)]">
          <AlertCircle size={16} />
          <span className="flex-1">{loadError}</span>
          <button type="button" className="hub-btn sm" onClick={() => void load()}>重试</button>
        </div>
      ) : (
        <div className="@container hub-card overflow-hidden" style={{ borderRadius: 16 }}>
          <table className="w-full table-fixed border-collapse text-left text-[13px]">
            <colgroup>
              <col className="w-[24%]" />
              <col className="w-[30%]" />
              <col className="hidden @[980px]:table-column" />
              <col className="w-[16%]" />
              <col className="w-[16%]" />
            </colgroup>
            <thead>
              <tr className="bg-[var(--hub-bg-2)] text-[11px] uppercase tracking-wide text-[var(--hub-ink-3)]">
                <th className="px-3 py-2.5 font-semibold">MCP</th>
                <th className="px-3 py-2.5 font-semibold">端点地址</th>
                <th className="hidden @[980px]:table-cell px-3 py-2.5 font-semibold">工具 / 服务器状态</th>
                <th className="px-3 py-2.5 font-semibold">个人订阅</th>
                <th className="px-3 py-2.5 font-semibold text-right pr-4">操作</th>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-10 text-center text-[var(--hub-ink-3)]">加载中…</td></tr>
              ) : pageItems.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-10 text-center text-[var(--hub-ink-3)]">没有匹配的单服务器端点</td></tr>
              ) : (
                pageItems.map((it) => {
                  const type = it.type || 'stdio';
                  const isExp = expanded.has(it.name);
                  return (
                    <React.Fragment key={it.name}>
                      <tr className="border-t border-[var(--hub-line-2)] hover:bg-[var(--hub-surface-hover)] align-middle">
                        <td className="px-3 py-3">
                          <div className="flex items-start gap-1.5 min-w-0">
                            <button
                              type="button"
                              className="hub-icon-btn sm mt-0.5 flex-shrink-0"
                              aria-label={isExp ? '收起详情' : '展开详情'}
                              onClick={() => toggleExpand(it.name)}
                            >
                              <ChevronRight size={13} className={isExp ? 'rotate-90 transition-transform' : 'transition-transform'} />
                            </button>
                            <div className="min-w-0">
                              <div className="font-medium text-[var(--hub-ink)] truncate" title={it.name}>
                                {it.displayName || it.name}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${ENDPOINT_TONES[type] || ENDPOINT_TONES.stdio}`}>
                                  {PROTO_LABELS[type] || type}
                                </span>
                                {it.visibility === 'public' ? (
                                  <span className="text-[10.5px] text-emerald-700 dark:text-emerald-400">公开</span>
                                ) : it.visibility === 'group' ? (
                                  <span className="text-[10.5px] text-blue-600 dark:text-blue-400">共享给你</span>
                                ) : (
                                  <span className="text-[10.5px] text-[var(--hub-ink-3)]">私有</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="overflow-hidden">
                            <EndpointShareCell
                              label={it.name}
                              endpointUrl={it.endpointUrl}
                              prefix="/mcp/single/"
                              openapiUrl={it.openapiUrl}
                              scope={{ mode: 'server', serverName: it.name }}
                            />
                          </div>
                        </td>
                        <td className="hidden @[980px]:table-cell px-3 py-3">
                          <div className="hub-mono text-[12px] font-medium text-[var(--hub-ink)]">{it.toolsCount} 工具</div>
                          <div className={`text-[11px] mt-0.5 ${it.serverEnabled && it.serverStatus === 'connected' ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--hub-ink-3)]'}`}>
                            {serverStatusLabel(it.serverStatus, it.serverEnabled)}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                            <Switch
                              size="compact"
                              checked={it.subscribed}
                              disabled={busyNames.has(it.name)}
                              onCheckedChange={(next) => void toggleSubscription(it.name, next)}
                              aria-label={`订阅 ${it.name} 到默认聚合`}
                            />
                            <span className={`text-[12px] whitespace-nowrap ${it.subscribed ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-[var(--hub-ink-3)]'}`}>
                              {it.subscribed ? '已订阅' : '未订阅'}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right pr-3">
                          <button
                            type="button"
                            className="hub-btn primary sm whitespace-nowrap"
                            onClick={() => navigate(it.setupPath)}
                          >
                            <Zap size={12} /> <span className="hidden @[560px]:inline">Setup</span>
                          </button>
                        </td>
                      </tr>
                      {isExp && (
                        <tr className="border-t border-[var(--hub-line-2)] bg-[var(--hub-bg-2)]">
                          <td colSpan={4} className="px-5 py-3.5">
                            <div className="grid grid-cols-1 @[900px]:grid-cols-2 gap-4">
                              <div className="min-w-0">
                                <div className="hub-sect mb-1.5">完整端点与 Setup 向导</div>
                                <div className="flex items-center gap-2 flex-wrap mb-2">
                                  <span className="hub-mono text-[12px] text-[var(--hub-ink)] break-all">{it.endpointUrl}</span>
                                  <button
                                    type="button"
                                    className="hub-btn ghost sm"
                                    onClick={() => {
                                      void copyText(it.endpointUrl).then((ok) =>
                                        showToast(ok ? t('common.copySuccess') : t('common.copyFailed'), ok ? 'success' : 'error'),
                                      );
                                    }}
                                  >
                                    <Copy size={12} /> 复制
                                  </button>
                                </div>
                                <Link to={it.setupPath} className="hub-mono text-[12px] text-[var(--hub-accent)] hover:underline break-all">
                                  Setup：{it.setupPath}
                                </Link>
                              </div>
                              <div className="min-w-0">
                                <div className="hub-sect mb-1.5">说明</div>
                                <p className="text-[12.5px] text-[var(--hub-ink-2)] leading-5 m-0">
                                  {it.description || '该端点直接连接这台 MCP 服务器；调用权限与可见性规则与网关一致。'}
                                </p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-[var(--hub-line-2)] text-[12px] text-[var(--hub-ink-3)]">
            <span>显示 {filtered.length ? (safePage - 1) * perPage + 1 : 0}-{Math.min(safePage * perPage, filtered.length)} / 共 {filtered.length} 个端点</span>
            <div className="flex items-center gap-2">
              <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} />
              <Select
                size="sm"
                value={String(perPage)}
                onChange={(v) => {
                  setPerPage(Number(v) || 10);
                  setPage(1);
                }}
                aria-label="每页条数"
                options={[
                  { value: '10', label: '10/页' },
                  { value: '20', label: '20/页' },
                  { value: '50', label: '50/页' },
                ]}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default McpEndpointsPage;
