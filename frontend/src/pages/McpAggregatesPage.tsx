import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Zap,
  Plus,
  Trash2,
  Search,
  RefreshCw,
  Sparkles,
  Pencil,
  ChevronRight,
  Users,
  Download,
  X,
} from 'lucide-react';
import { apiGet, apiPost, apiPut, apiDelete } from '@/utils/fetchInterceptor';
import type { ApiResponse } from '@/types';
import type { PersonalGroupDto, PersonalServerEndpointDto, PersonalSpaceDto } from '@/types/space';
import { Switch } from '@/components/ui/ToggleGroup';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { EndpointShareCell } from '@/components/space/EndpointShareCell';
import { useToast } from '@/contexts/ToastContext';
import { copyText } from '@/utils/clipboard';
import { getBasePath } from '@/utils/runtime';

interface GroupEditorProps {
  group: PersonalGroupDto | null;
  candidates: PersonalServerEndpointDto[];
  onClose: () => void;
  onSaved: () => void;
}

const GroupEditorModal: React.FC<GroupEditorProps> = ({ group, candidates, onClose, onSaved }) => {
  const { showToast } = useToast();
  const isNew = !group;
  const isDefault = Boolean(group?.isDefault);
  const [title, setTitle] = useState(group?.title || '');
  const [slug, setSlug] = useState(group?.slug || '');
  const [instructions, setInstructions] = useState(group?.instructions || '');
  const [servers, setServers] = useState<string[]>(group?.servers || []);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [saving, onClose]);

  const toggleServer = (name: string) => {
    setServers((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));
  };

  const save = async () => {
    if (!isDefault && !title.trim()) {
      showToast('请填写分组名称', 'error');
      return;
    }
    setSaving(true);
    try {
      const body = isDefault
        ? { serverNames: servers }
        : { title: title.trim(), slug: slug.trim() || undefined, instructions, serverNames: servers };
      const res = isNew
        ? await apiPost<ApiResponse<PersonalGroupDto>>('/me/groups', body)
        : await apiPut<ApiResponse<PersonalGroupDto>>(`/me/groups/${encodeURIComponent(group.id)}`, body);
      if (!res.success) throw new Error(res.message || '保存失败');
      showToast(isDefault ? '默认聚合已更新，并同步到个人订阅' : '个人分组已保存', 'success');
      onSaved();
      onClose();
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/40"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="hub-card w-full max-w-[680px] max-h-[88vh] flex flex-col overflow-hidden" style={{ borderRadius: 18 }}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--hub-line-2)]">
          <div>
            <h3 className="text-[16px] font-semibold m-0">
              {isNew ? '新建个人分组' : isDefault ? '配置默认聚合（订阅同步）' : `配置个人分组 · ${group?.title}`}
            </h3>
            <p className="text-[12px] text-[var(--hub-ink-3)] mt-1 mb-0">
              {isDefault
                ? '成员与 MCP端点 中的个人订阅开关共用一份数据，保存后两边同步更新。'
                : '此分组仅属于当前登录账号，保存只影响你自己的组。'}
            </p>
          </div>
          <button type="button" className="hub-icon-btn" onClick={onClose} aria-label="关闭" disabled={saving}>
            <X size={16} />
          </button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4">
          {!isDefault && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pg-title" className="block text-[12px] font-medium mb-1.5">分组名称 *</label>
                  <input
                    id="pg-title"
                    className="hub-input w-full"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    autoComplete="off"
                    placeholder="例如 前端日常"
                  />
                </div>
                <div>
                  <label htmlFor="pg-slug" className="block text-[12px] font-medium mb-1.5">URL 路径段 slug</label>
                  <input
                    id="pg-slug"
                    className="hub-input w-full hub-mono"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
                    autoComplete="off"
                    placeholder="frontend-daily（留空自动派生）"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="pg-inst" className="block text-[12px] font-medium mb-1.5">MCP Instructions（连接分组时发给模型的说明）</label>
                <textarea
                  id="pg-inst"
                  className="hub-input w-full h-auto py-2"
                  rows={2}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  autoComplete="off"
                  placeholder="例如：优先使用只读工具，变更前先说明计划"
                />
              </div>
            </>
          )}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12px] font-medium">成员服务器（可选范围：你有权限的 {candidates.length} 台）</span>
              <span className="text-[11.5px] text-[var(--hub-ink-3)]">已选 {servers.length} 台</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[260px] overflow-y-auto pr-1">
              {candidates.map((s) => (
                <label
                  key={s.name}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer text-[12.5px] ${
                    servers.includes(s.name)
                      ? 'border-[var(--hub-accent)] bg-[var(--hub-accent-soft)]'
                      : 'border-[var(--hub-line)] hover:bg-[var(--hub-surface-hover)]'
                  }`}
                >
                  <input type="checkbox" checked={servers.includes(s.name)} onChange={() => toggleServer(s.name)} />
                  <span className="truncate flex-1 font-medium">{s.name}</span>
                  <span className="text-[10.5px] text-[var(--hub-ink-3)]">{s.type}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--hub-line-2)]">
          <button type="button" className="hub-btn" onClick={onClose} disabled={saving}>取消</button>
          <button type="button" className="hub-btn primary" onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
};

const McpAggregatesPage: React.FC = () => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [space, setSpace] = useState<PersonalSpaceDto | null>(null);
  const [candidates, setCandidates] = useState<PersonalServerEndpointDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | 'default' | 'custom'>('all');
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<{ open: boolean; group: PersonalGroupDto | null }>({ open: false, group: null });
  const [deleteTarget, setDeleteTarget] = useState<PersonalGroupDto | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = async () => {
    setLoading(true);
    try {
      const [spRes, epRes] = await Promise.all([
        apiGet<ApiResponse<PersonalSpaceDto>>('/me/space'),
        apiGet<ApiResponse<PersonalServerEndpointDto[]>>('/me/endpoints'),
      ]);
      if (!spRes.success || !spRes.data) throw new Error(spRes.message || '加载失败');
      setSpace(spRes.data);
      if (epRes.success && epRes.data) setCandidates(epRes.data);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '加载个人聚合失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const allGroups = useMemo(() => {
    if (!space) return [];
    return [space.defaultGroup, ...space.customGroups];
  }, [space]);

  const visibleGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allGroups.filter((g) => {
      if (tab === 'default' && !g.isDefault) return false;
      if (tab === 'custom' && g.isDefault) return false;
      if (q && !(g.title + ' ' + g.slug + ' ' + g.servers.join(' ')).toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allGroups, tab, search]);

  const toggleGroupEnabled = async (g: PersonalGroupDto, next: boolean) => {
    try {
      const res = await apiPut<ApiResponse<PersonalGroupDto>>(`/me/groups/${encodeURIComponent(g.id)}`, { enabled: next });
      if (!res.success) throw new Error(res.message || '保存失败');
      showToast(next ? `已启用「${g.title}」` : `已停用「${g.title}」（仅影响你的个人组）`, 'success');
      await load();
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存失败', 'error');
    }
  };

  const toggleSmart = async (next: boolean) => {
    try {
      const res = await apiPut<ApiResponse<PersonalSpaceDto>>('/me/smart', { enabled: next });
      if (!res.success || !res.data) throw new Error(res.message || '保存失败');
      setSpace(res.data);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存失败', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const res = await apiDelete<ApiResponse<{ deleted: boolean }>>(`/me/groups/${encodeURIComponent(deleteTarget.id)}`);
    if (!res.success) {
      showToast(res.message || '删除失败', 'error');
      return;
    }
    setDeleteTarget(null);
    showToast('已删除你的个人分组', 'success');
    await load();
  };

  const exportMyGroups = () => {
    const mcpServers: Record<string, unknown> = {};
    for (const g of visibleGroups) {
      mcpServers[`${g.owner}-${g.slug}`] = { type: 'http', url: g.endpointUrl };
    }
    const blob = new Blob([JSON.stringify({ mcpServers }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `onehub-groups-${space?.username || 'me'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const basePrefix = getBasePath();
  const smartPath = `${basePrefix}/mcp/smart/$smart`;
  const smartOrigin = space?.defaultGroup.endpointUrl
    ? new URL(space.defaultGroup.endpointUrl).origin
    : typeof window !== 'undefined'
      ? window.location.origin
      : '';
  const smartUrl = `${smartOrigin}${smartPath}`;

  const u = space?.username || '';

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
        <div>
          <h1 className="hub-h1">{t('mcpSpace.aggregatesTitle', { defaultValue: 'MCP聚合' })}</h1>
          <p className="hub-sub">
            {t('mcpSpace.aggregatesDesc', {
              defaultValue: `这里只有你自己创建的个人组（owner = ${u}），地址统一为 /mcp/group/${u}/<group>，不会修改任何全局组。`,
              user: u,
            })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="hub-btn" onClick={exportMyGroups}>
            <Download size={13} /> 导出 mcp.json
          </button>
          <button type="button" className="hub-btn" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            {t('common.refresh', { defaultValue: '刷新' })}
          </button>
          <button type="button" className="hub-btn primary" onClick={() => setEditor({ open: true, group: null })}>
            <Plus size={14} /> {t('mcpSpace.newPersonalGroup', { defaultValue: '新建个人分组' })}
          </button>
        </div>
      </div>

      <div className="hub-card px-4 py-3 mb-4 flex items-center gap-2.5" style={{ borderRadius: 12 }}>
        <Users size={15} className="text-[var(--hub-accent)] flex-shrink-0" />
        <div className="text-[12.5px] text-[var(--hub-ink-2)]">
          当前个人空间：<span className="hub-mono font-semibold text-[var(--hub-accent)]">/mcp/group/{u}/</span>
          <span className="ms-2">系统不设置全局组，每个人只能查看和修改自己账号下的分组。</span>
        </div>
      </div>

      <div className="hub-card inline-flex p-1 mb-4" style={{ borderRadius: 12 }}>
        {(
          [
            ['all', '全部我的组', allGroups.length],
            ['default', '默认聚合', space ? 1 : 0],
            ['custom', '自建分组', space ? space.customGroups.length : 0],
          ] as const
        ).map(([key, label, cnt]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-4 h-7 rounded-lg text-[12.5px] font-medium transition-colors ${
              tab === key
                ? 'bg-[var(--hub-accent)] text-white'
                : 'text-[var(--hub-ink-2)] hover:text-[var(--hub-ink)]'
            }`}
          >
            {label} <span className="hub-mono text-[11px] opacity-80">{cnt}</span>
          </button>
        ))}
      </div>

      <div className="hub-card px-4 py-3 mb-4 flex flex-wrap items-center justify-between gap-3" style={{ borderRadius: 14 }}>
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-[var(--hub-accent-soft)] text-[var(--hub-accent)] flex items-center justify-center flex-shrink-0">
            <Sparkles size={17} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-[13.5px]">智能路由入口 ($smart)</span>
              <span className="hub-tag hub-mono">/mcp/smart/$smart</span>
            </div>
            <div className="text-[11.5px] text-[var(--hub-ink-3)] mt-0.5">按工具向量索引自动挑选工具；右侧开关仅控制你个人的默认启用状态。</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <EndpointShareCell
            label="onehub-smart"
            endpointUrl={smartUrl}
            prefix="智能"
            scope={{ mode: 'all', label: 'onehub-smart' }}
          />
          <div className="flex items-center gap-2">
            <Switch
              size="compact"
              checked={space?.smartEnabled !== false}
              onCheckedChange={(next) => void toggleSmart(next)}
              aria-label="智能路由个人启用状态"
            />
            <span className={`text-[12px] ${space?.smartEnabled !== false ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--hub-ink-3)]'}`}>
              {space?.smartEnabled !== false ? '个人已启用' : '个人未启用'}
            </span>
          </div>
          <button type="button" className="hub-btn primary sm" onClick={() => navigate(`${smartPath}/setup`)}>
            <Zap size={12} /> Setup
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="hub-card flex items-center gap-2 px-2.5 flex-1 min-w-[180px] max-w-[320px] h-8">
          <Search size={13} className="text-[var(--hub-ink-3)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索我的分组名称或成员…"
            className="flex-1 bg-transparent outline-none text-[13px] text-[var(--hub-ink)]"
            aria-label="搜索我的分组"
          />
        </div>
      </div>

      <div className="@container hub-card overflow-hidden" style={{ borderRadius: 16 }}>
        <table className="w-full table-fixed border-collapse text-left text-[13px]">
          <colgroup>
            <col className="w-[24%]" />
            <col className="w-[31%]" />
            <col className="hidden @[1000px]:table-column" />
            <col className="w-[16%]" />
            <col className="w-[15%]" />
          </colgroup>
          <thead>
            <tr className="bg-[var(--hub-bg-2)] text-[11px] uppercase tracking-wide text-[var(--hub-ink-3)]">
              <th className="px-3 py-2.5 font-semibold">我的分组</th>
              <th className="px-3 py-2.5 font-semibold">聚合端点地址</th>
              <th className="hidden @[1000px]:table-cell px-3 py-2.5 font-semibold">成员与工具</th>
              <th className="px-3 py-2.5 font-semibold">个人组状态</th>
              <th className="px-3 py-2.5 font-semibold text-right pr-3">操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && !space ? (
              <tr><td colSpan={4} className="px-4 py-10 text-center text-[var(--hub-ink-3)]">加载中…</td></tr>
            ) : visibleGroups.length === 0 ? (
              <tr><td colSpan={4} className="px-4 py-10 text-center text-[var(--hub-ink-3)]">没有匹配的个人分组</td></tr>
            ) : (
              visibleGroups.map((g) => {
                const isExp = expanded.has(g.id);
                return (
                  <React.Fragment key={g.id}>
                    <tr className="border-t border-[var(--hub-line-2)] hover:bg-[var(--hub-surface-hover)] align-middle">
                      <td className="px-3 py-3">
                        <div className="flex items-start gap-1.5 min-w-0">
                          <button
                            type="button"
                            className="hub-icon-btn sm mt-0.5 flex-shrink-0"
                            aria-label={isExp ? '收起' : '展开'}
                            onClick={() =>
                              setExpanded((prev) => {
                                const s = new Set(prev);
                                if (s.has(g.id)) s.delete(g.id);
                                else s.add(g.id);
                                return s;
                              })
                            }
                          >
                            <ChevronRight size={13} className={isExp ? 'rotate-90 transition-transform' : 'transition-transform'} />
                          </button>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <b className="truncate text-[var(--hub-ink)]" title={g.title}>{g.title}</b>
                              {g.isDefault && <span className="hub-tag text-[10px] text-[var(--hub-accent)] bg-[var(--hub-accent-soft)] border-0">默认·同步</span>}
                            </div>
                            <div className="hub-mono text-[10.5px] text-[var(--hub-ink-3)] truncate mt-0.5">owner: {g.owner}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <EndpointShareCell
                          label={`group/${g.owner}/${g.slug}`}
                          endpointUrl={g.endpointUrl}
                          prefix="/mcp/" 
                          openapiUrl={g.openapiUrl}
                          scope={{ mode: 'all', label: g.slug }}
                        />
                      </td>
                      <td className="hidden @[1000px]:table-cell px-3 py-3">
                        <div className="hub-mono text-[12px] font-medium">{g.serverCount} 台 · {g.toolsCount} 工具</div>
                        <div className="text-[11px] text-[var(--hub-ink-3)] mt-0.5">{g.onlineServerCount} 台服务器在线</div>
                      </td>
                      <td className="px-2 @[640px]:px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <Switch
                            size="compact"
                            checked={g.enabled}
                            onCheckedChange={(next) => void toggleGroupEnabled(g, next)}
                            aria-label={`启用或停用分组 ${g.title}`}
                          />
                          <span className={`hidden @[560px]:inline text-[12px] whitespace-nowrap ${g.enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--hub-ink-3)]'}`}>
                            {g.enabled ? '已启用' : '已停用'}
                          </span>
                        </div>
                      </td>
                      <td className="px-2 @[640px]:px-3 py-3 text-right pr-3">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            className="hub-btn primary sm"
                            onClick={() => navigate(g.setupPath)}
                            title="打开该分组的 Setup 接入向导"
                          >
                            <Zap size={12} /> <span className="hidden @[1180px]:inline">Setup</span>
                          </button>
                          <button
                            type="button"
                            className="hub-icon-btn"
                            onClick={() => setEditor({ open: true, group: g })}
                            title={g.isDefault ? '配置成员（同步订阅）' : '编辑个人分组'}
                            aria-label={`配置 ${g.title}`}
                          >
                            <Pencil size={14} />
                          </button>
                          {!g.isDefault && (
                            <button
                              type="button"
                              className="hub-icon-btn text-[var(--hub-ink-3)] hover:text-[var(--hub-err)] focus:text-[var(--hub-err)]"
                              onClick={() => setDeleteTarget(g)}
                              title="删除我的分组"
                              aria-label={`删除分组 ${g.title}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isExp && (
                      <tr className="border-t border-[var(--hub-line-2)] bg-[var(--hub-bg-2)]">
                        <td colSpan={4} className="px-5 py-3.5">
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {g.servers.map((name) => (
                              <span key={name} className="hub-tag hub-mono">{name}</span>
                            ))}
                            {!g.servers.length && <span className="text-[12px] text-[var(--hub-ink-3)]">暂未包含成员服务器</span>}
                          </div>
                          {g.instructions && <p className="text-[12px] text-[var(--hub-ink-2)] m-0">Instructions：{g.instructions}</p>}
                          <button
                            type="button"
                            className="hub-btn ghost sm mt-2"
                            onClick={() => {
                              void copyText(g.endpointUrl).then((ok) =>
                                showToast(ok ? t('common.copySuccess') : t('common.copyFailed'), ok ? 'success' : 'error'),
                              );
                            }}
                          >
                            复制完整 URL：{g.endpointUrl}
                          </button>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
        <div className="px-4 py-2.5 border-t border-[var(--hub-line-2)] text-[12px] text-[var(--hub-ink-3)]">
          当前空间：{u} · 共 {visibleGroups.length} 个个人组
        </div>
      </div>

      {editor.open && (
        <GroupEditorModal
          group={editor.group}
          candidates={candidates}
          onClose={() => setEditor({ open: false, group: null })}
          onSaved={() => void load()}
        />
      )}

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
        title="删除我的个人分组"
        message={deleteTarget ? `确定删除你创建的分组「${deleteTarget.title}」（${deleteTarget.path}）吗？只会删除你自己的这个组，不影响服务器本身。` : ''}
        confirmText="删除分组"
        variant="danger"
      />
    </div>
  );
};

export default McpAggregatesPage;
