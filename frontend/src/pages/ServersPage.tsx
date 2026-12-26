import React, { useCallback, useMemo, useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, RefreshCw, Search, Upload, FileCode, AlertCircle, X, Sparkles } from 'lucide-react';
import { Server } from '@/types';
import ServerResourceOverview from '@/components/ServerResourceOverview';
import { useServerResources } from '@/hooks/useServerResources';
import ServerCard from '@/components/ServerCard';
import AddServerForm from '@/components/AddServerForm';
import EditServerForm from '@/components/EditServerForm';
import type { ServerFormTab } from '@/utils/serverFormUi';
import McpbUploadForm from '@/components/McpbUploadForm';
import JSONImportForm from '@/components/JSONImportForm';
import QuickPasteModal from '@/components/QuickPasteModal';
import Pagination from '@/components/ui/Pagination';
import { Select } from '@/components/ui/Select';
import OverflowTipHost from '@/components/ui/OverflowTipHost';
import { useServerData } from '@/hooks/useServerData';
import { useRuntimeSettings } from '@/hooks/useSettingsData';
import { useToolBaselines } from '@/hooks/useNewTools';
import { useAuth } from '@/contexts/AuthContext';
import { serverCostRevision } from '@/utils/costRevision';
import { useCostData } from '@/hooks/useCostData';
import {
  filterServers,
  selectServerPage,
  getServerFilterCounts,
  getServerRuntimeKind,
  type ServerFilter,
  type ServerRuntimeFilter,
} from '@/utils/serverFilters';
import { resolveDuplicateResponse } from '@/utils/serverDuplicate';
import { SERVER_PAGE_SIZE_OPTIONS } from '@/utils/serverPageSize';
import {
  buildTagFilterOptions,
  getServerTagOptions,
  serverHasTag,
  shouldClearTagFilter,
  tagKey,
} from '@/utils/serverTags';

const ServersPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    allServers,
    error,
    setError,
    isLoading,
    hasLoadedServers,
    currentPage,
    serversPerPage,
    setCurrentPage,
    setServersPerPage,
    handleServerAdd,
    handleServerEdit,
    handleServerRemove,
    handleServerToggle,
    handleServerVisibilityChange,
    handleServerReload,
    handleServerReinstall,
    handleServerLifecycle,
    handleServerOAuthDisconnect,
    triggerRefresh,
  } = useServerData({ refreshOnMount: true });

  const { serverCosts } = useCostData(serverCostRevision(allServers));
  const { auth } = useAuth();
  const { resources, refresh: refreshResources } = useServerResources(15000, auth.user?.username);
  const { nameSeparator, initialLoading } = useRuntimeSettings();
  useToolBaselines(
    allServers,
    nameSeparator,
    auth.user?.username,
    hasLoadedServers && !initialLoading && !auth.loading,
  );

  const [editingServer, setEditingServer] = useState<Server | null>(null);
  const [editingInitialTab, setEditingInitialTab] = useState<ServerFormTab | undefined>(undefined);
  const [duplicateServer, setDuplicateServer] = useState<Server | null>(null);
  const [duplicatingServer, setDuplicatingServer] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showMcpbUpload, setShowMcpbUpload] = useState(false);
  const [showJsonImport, setShowJsonImport] = useState(false);
  const [showQuickPaste, setShowQuickPaste] = useState(false);
  const [filter, setFilter] = useState<ServerFilter>('all');
  const [runtimeFilter, setRuntimeFilter] = useState<ServerRuntimeFilter>('all');
  const [sortKey, setSortKey] = useState<'default' | 'memory' | 'name'>('default');
  const [search, setSearch] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const tagFilter = tagKey(searchParams.get('tag') ?? '');
  const setTagFilter = useCallback(
    (value: string) =>
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value) {
            next.set('tag', value);
          } else {
            next.delete('tag');
          }
          return next;
        },
        { replace: true },
      ),
    [setSearchParams],
  );

  const counts = useMemo(() => getServerFilterCounts(allServers), [allServers]);
  const tabCounts = useMemo(
    () =>
      tagFilter
        ? getServerFilterCounts(allServers.filter((server) => serverHasTag(server, tagFilter)))
        : counts,
    [allServers, tagFilter, counts],
  );
  const tagOptions = useMemo(
    () => buildTagFilterOptions(filterServers(allServers, filter), allServers, tagFilter),
    [allServers, filter, tagFilter],
  );
  const allTagOptions = useMemo(() => getServerTagOptions(allServers), [allServers]);

  useEffect(() => {
    if (shouldClearTagFilter(tagFilter, hasLoadedServers, allTagOptions)) {
      setTagFilter('');
    }
  }, [hasLoadedServers, allTagOptions, tagFilter, setTagFilter]);

  const runtimeCounts = useMemo(() => {
    const counts = { sandbox: 0, general: 0, shared: 0, local: 0, remote: 0 };
    for (const server of allServers) counts[getServerRuntimeKind(server)] += 1;
    return counts;
  }, [allServers]);

  const runtimeScopedServers = useMemo(
    () =>
      runtimeFilter === 'all'
        ? allServers
        : allServers.filter((server) => getServerRuntimeKind(server) === runtimeFilter),
    [allServers, runtimeFilter],
  );

  const sortCompare = useMemo(() => {
    if (sortKey === 'name') return (a: Server, b: Server) => a.name.localeCompare(b.name);
    if (sortKey === 'memory') {
      return (a: Server, b: Server) =>
        (resources?.servers[b.name]?.memUsedMb ?? 0) - (resources?.servers[a.name]?.memUsedMb ?? 0);
    }
    return undefined;
  }, [sortKey, resources]);

  // Filter against the full list and paginate the filtered result client-side,
  // so status filters reach servers that live on other pagination pages.
  const { servers: visibleServers, pagination: clientPagination } = useMemo(
    () =>
      selectServerPage(runtimeScopedServers, filter, search, currentPage, serversPerPage, tagFilter, {
        compare: sortCompare,
      }),
    [runtimeScopedServers, filter, search, currentPage, serversPerPage, tagFilter, sortCompare],
  );

  // Sync currentPage when client-side pagination clamps it (filter/search narrows results).
  useEffect(() => {
    if (clientPagination.page !== currentPage) {
      setCurrentPage(clientPagination.page);
    }
  }, [clientPagination.page, currentPage, setCurrentPage]);

  // Edit opens the modal from a `GET /servers/<name>` response, so it has the
  // same interleave race the Duplicate B1 guard fixes: click Edit on A, then
  // click Edit on B while A's request is still in flight - A's late response
  // would otherwise overwrite `editingServer` after B's already opened, and
  // `EditServerForm.handleSubmit` would `PUT` B's form values onto A (silent
  // cross-server write, same causal mechanism as the Duplicate race).
  //
  // Fix: same B1 pattern - a monotonically increasing request id that is never
  // reset. Each accepted click bumps it; the response is only committed if its
  // id is still the latest, so a superseded/stale response is dropped. The
  // commit check is a plain equality comparison (the `resolveDuplicateResponse`
  // helper is left to the Duplicate flow, whose busy-clear `finally` is the
  // only consumer of the 'commit' | 'stale' wording). Edit has no busy
  // indicator, so there is no spinner state to guard here. The ref is separate
  // from `duplicateRequestId` on purpose: the two flows are unrelated, and
  // sharing one counter would let a click in one flow discard the other's
  // in-flight response.
  const editRequestId = useRef(0); // bumped on every accepted click
  const handleEditClick = async (server: Server, initialTab?: ServerFormTab) => {
    const requestId = ++editRequestId.current;
    const fullServerData = await handleServerEdit(server);
    // Drop a stale response: a newer click superseded this request, so
    // committing it would open the modal for the wrong server.
    if (requestId !== editRequestId.current) return;
    if (fullServerData) {
      setEditingInitialTab(initialTab);
      setEditingServer(fullServerData);
    }
  };

  // Duplicate pre-fills the add form, so it needs the same full stored
  // configuration the edit flow loads - the card only carries the list
  // projection, which has no env/headers/credential template (#1187).
  //
  // B1: guard against interleaved clicks. A slow `GET /servers/A` can still be
  // in flight when the user clicks Duplicate on B (the `duplicatingServer`
  // guard only blocks re-clicking the *same* name). Without a guard the two
  // responses would race and the stale one could overwrite the prefill after
  // the modal already opened, so the form would show one server while
  // `handleSubmit` re-attaches another server's capability overrides to the
  // payload (silent cross-server data corruption).
  //
  // Fix: a monotonically increasing request id (never reset). Each accepted
  // click bumps it; the response is only committed if its request id is still
  // the latest (any superseded/stale response is dropped). The `finally` also
  // only clears the busy indicator when this request is still the latest, so a
  // superseded request's late return can no longer clear the newer request's
  // spinner early. Because the id is monotonic and never reset, the winning
  // request always satisfies `requestId === duplicateRequestId.current` in both
  // the commit check and the `finally`, so the busy indicator is always cleared.
  const duplicateRequestId = useRef(0); // bumped on every accepted click
  const handleDuplicateClick = async (server: Server) => {
    // Ignore repeat clicks while this server's stored config is still loading,
    // so a slow request cannot fire twice.
    if (duplicatingServer === server.name) return;
    const requestId = ++duplicateRequestId.current;
    setDuplicatingServer(server.name);
    try {
      const fullServerData = await handleServerEdit(server);
      // Drop a stale response: a newer click superseded this request, so
      // committing it would overwrite the prefill with the wrong server.
      if (resolveDuplicateResponse(requestId, duplicateRequestId.current) === 'stale') return;
      if (fullServerData) setDuplicateServer(fullServerData);
    } finally {
      // Only clear the busy indicator when this request is still the latest;
      // a superseded request must not erase the newer request's spinner. On the
      // winning path `resolveDuplicateResponse` returns 'commit'
      // (`requestId === duplicateRequestId.current` holds), so the busy
      // indicator is always cleared here.
      if (resolveDuplicateResponse(requestId, duplicateRequestId.current) === 'commit') {
        setDuplicatingServer(null);
      }
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      triggerRefresh();
      void refreshResources();
      await new Promise((resolve) => setTimeout(resolve, 400));
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div>
      <OverflowTipHost />
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="hub-h1">{t('pages.servers.title')}</h1>
          <p className="hub-sub">
            <span className="hub-num">{counts.all}</span> {t('common.countServer', { count: counts.all })} ·{' '}
            <span className="hub-num">{counts.online}</span> {t('status.online')} ·{' '}
            {counts.requestScoped > 0 && (
              <>
                <span className="hub-num">{counts.requestScoped}</span> {t('status.requestScoped')} ·{' '}
              </>
            )}
            <span className="hub-num">{counts.issues}</span>{' '}
            {t('common.inactive') || 'issues'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="hub-btn" onClick={() => navigate('/market')}>
            <Plus size={13} /> {t('nav.market')}
          </button>
          <button className="hub-btn primary" onClick={() => setShowQuickPaste(true)}>
            <Sparkles size={13} /> 智能粘贴
          </button>
          <button className="hub-btn" onClick={() => setShowJsonImport(true)}>
            <FileCode size={13} /> {t('jsonImport.button')}
          </button>
          <button className="hub-btn" onClick={() => setShowMcpbUpload(true)}>
            <Upload size={13} /> {t('mcpb.upload')}
          </button>
          <button
            className="hub-btn"
            onClick={handleRefresh}
            disabled={isRefreshing}
            aria-label={t('common.refresh')}
          >
            <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
            {t('common.refresh')}
          </button>
          <AddServerForm
            onAdd={handleServerAdd}
            duplicateSource={duplicateServer}
            onDuplicateCancel={() => setDuplicateServer(null)}
          />
        </div>
      </div>

      {error && (
        <div
          className="hub-card flex items-center justify-between gap-3 mb-4"
          style={{
            padding: '10px 14px',
            borderColor: 'oklch(0.85 0.1 25)',
            background: 'oklch(0.97 0.03 25)',
            color: 'oklch(0.4 0.18 25)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle size={14} className="flex-shrink-0" />
            <span className="truncate text-[13px]">{error}</span>
          </div>
          <button
            className="hub-icon-btn sm"
            onClick={() => setError(null)}
            aria-label={t('app.closeButton')}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <ServerResourceOverview overview={resources?.overview ?? null} />

      {/* Toolbar */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <div
          className="hub-card flex flex-wrap items-center"
          style={{ padding: 2, borderRadius: 7, background: 'var(--hub-surface)' }}
        >
          {(
            [
              ['all', t('common.all') || 'All', tabCounts.all],
              ['online', t('status.online'), tabCounts.online],
              ...(counts.requestScoped > 0 || filter === 'requestScoped'
                ? [['requestScoped', t('status.requestScoped'), tabCounts.requestScoped]]
                : []),
              ['issues', t('common.inactive') || 'Issues', tabCounts.issues],
              ['disabled', t('pages.dashboard.disabledServers') || 'Disabled', tabCounts.disabled],
            ] as [ServerFilter, string, number][]
          ).map(([k, l, n]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className="inline-flex items-center gap-1.5 px-3 text-[12px]"
              style={{
                height: 24,
                borderRadius: 5,
                background: filter === k ? 'var(--hub-bg-2)' : 'transparent',
                color: filter === k ? 'var(--hub-ink)' : 'var(--hub-ink-3)',
                border: '1px solid ' + (filter === k ? 'var(--hub-line)' : 'transparent'),
              }}
            >
              {l}
              <span className="hub-mono" style={{ fontSize: 11, color: 'var(--hub-ink-3)' }}>
                {n}
              </span>
            </button>
          ))}
        </div>

        <div
          className="hub-card flex flex-wrap items-center"
          style={{ padding: 2, borderRadius: 7, background: 'var(--hub-surface)' }}
        >
          {(
            [
              ['all', t('server.runtimeFilterAll', { defaultValue: '全部环境' }), allServers.length],
              ['sandbox', t('server.runtimeFilterSandbox', { defaultValue: '沙箱' }), runtimeCounts.sandbox],
              ['general', t('server.runtimeFilterGeneral', { defaultValue: '通用沙箱' }), runtimeCounts.general],
              ['shared', t('server.runtimeFilterShared', { defaultValue: '共用容器' }), runtimeCounts.shared],
              ['local', t('server.runtimeFilterLocal', { defaultValue: '本机' }), runtimeCounts.local],
              ['remote', t('server.runtimeFilterRemote', { defaultValue: '远端' }), runtimeCounts.remote],
            ] as [ServerRuntimeFilter, string, number][]
          ).map(([k, l, n]) => (
            <button
              key={k}
              onClick={() => {
                setRuntimeFilter(k);
                setCurrentPage(1);
              }}
              className="inline-flex items-center gap-1.5 px-3 text-[12px]"
              style={{
                height: 24,
                borderRadius: 5,
                background: runtimeFilter === k ? 'var(--hub-bg-2)' : 'transparent',
                color: runtimeFilter === k ? 'var(--hub-ink)' : 'var(--hub-ink-3)',
                border: '1px solid ' + (runtimeFilter === k ? 'var(--hub-line)' : 'transparent'),
              }}
            >
              {l}
              <span className="hub-mono" style={{ fontSize: 11, color: 'var(--hub-ink-3)' }}>
                {n}
              </span>
            </button>
          ))}
        </div>

        {allTagOptions.length > 0 && (
          <Select
            value={tagFilter}
            onChange={(nextValue) => setTagFilter(nextValue)}
            aria-label={t('server.tagFilter')}
            size="sm"
            mutedWhenEmpty
            style={{ maxWidth: 200 }}
            options={[
              { value: '', label: t('server.allTags') },
              ...tagOptions.map(({ value, label, count }) => ({
                value,
                label: `${label} (${count})`,
              })),
            ]}
          />
        )}

        <div
          className="hub-card flex items-center gap-2 px-2.5 flex-1"
          style={{ height: 30, background: 'var(--hub-surface)', maxWidth: 360 }}
        >
          <Search size={13} style={{ color: 'var(--hub-ink-3)' }} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 bg-transparent outline-none text-[13px]"
            style={{ color: 'var(--hub-ink)' }}
            placeholder={t('server.searchPlaceholder') || 'Search…'}
          />
          {search && (
            <button onClick={() => setSearch('')} className="hub-icon-btn sm">
              <X size={11} />
            </button>
          )}
        </div>

        <div style={{ minWidth: 150 }}>
          <Select
            size="sm"
            value={sortKey}
            onChange={(value) => {
              setSortKey(
                value === 'memory' || value === 'name' ? value : 'default',
              );
              setCurrentPage(1);
            }}
            options={[
              { value: 'default', label: t('server.sortDefault', { defaultValue: '排序：默认' }) },
              { value: 'memory', label: t('server.sortMemory', { defaultValue: '排序：内存占用' }) },
              { value: 'name', label: t('server.sortName', { defaultValue: '排序：名称' }) },
            ]}
            aria-label={t('server.sortLabel', { defaultValue: '排序' })}
          />
        </div>

        <div className="ml-auto hub-mono text-[12px]" style={{ color: 'var(--hub-ink-3)' }}>
          {hasLoadedServers ? `${clientPagination.total}/${runtimeScopedServers.length}` : '—'}
        </div>
      </div>

      {/* List */}
      {isLoading && allServers.length === 0 ? (
        <div className="hub-card p-6 flex items-center justify-center">
          <div className="flex flex-col items-center gap-2">
            <RefreshCw size={20} className="animate-spin" style={{ color: 'var(--hub-ink-3)' }} />
            <p style={{ color: 'var(--hub-ink-3)' }}>{t('app.loading')}</p>
          </div>
        </div>
      ) : visibleServers.length === 0 ? (
        <div className="hub-card p-10 text-center" style={{ color: 'var(--hub-ink-3)' }}>
          <p>{allServers.length === 0 ? t('app.noServers') : t('market.noServers')}</p>
        </div>
      ) : (
        <>
          <div className="@container flex flex-col">
            <div className="hub-server-card-row hub-server-list-head" aria-hidden="true">
              <span>{t('server.listColInstanceId', { defaultValue: '实例 ID' })}</span>
              <span>{t('server.listColUsage', { defaultValue: 'CPU / 内存' })}</span>
              <div className="hub-server-list-head-lead">
                <span className="hub-server-list-head-status" style={{ marginLeft: 22 }}>
                  {t('server.status')}
                </span>
                <div className="hub-server-list-head-grid">
                  <span>{t('server.listColName')}</span>
                  <span>{t('server.listColId')}</span>
                  <span>{t('server.listColVersion')}</span>
                  <span>{t('server.listColMode')}</span>
                </div>
              </div>
              <span>{t('server.listColType')}</span>
              <span>{t('server.listColVisibility')}</span>
              <span>{t('server.tools')}</span>
              <span>{t('server.prompts')}</span>
              <span>{t('nav.resources')}</span>
              <span>{t('server.listColContext')}</span>
              <span />
              <span className="hub-server-list-head-protocol">{t('server.listColProtocolActions')}</span>
            </div>
            {visibleServers.map((server) => (
              <ServerCard
                key={server.name}
                server={server}
                cost={serverCosts.find((c) => c.name === server.name)}
                resource={resources?.servers?.[server.name]}
                onRemove={handleServerRemove}
                onEdit={handleEditClick}
                onDuplicate={handleDuplicateClick}
                isDuplicating={duplicatingServer === server.name}
                onToggle={handleServerToggle}
                onVisibilityChange={handleServerVisibilityChange}
                onRefresh={triggerRefresh}
                onReload={handleServerReload}
                onReinstall={handleServerReinstall}
                onLifecycle={handleServerLifecycle}
                onOAuthDisconnect={handleServerOAuthDisconnect}
              />
            ))}
          </div>

          <div className="flex flex-col items-center gap-2 mt-4 text-[12px] sm:flex-row" style={{ color: 'var(--hub-ink-3)' }}>
            <div className="flex-[2]">
              {t('common.showing', {
                start: (clientPagination.page - 1) * clientPagination.limit + 1,
                end: Math.min(clientPagination.page * clientPagination.limit, clientPagination.total),
                total: clientPagination.total,
              })}
            </div>
            <div className="flex-[4] flex justify-center">
              {clientPagination.totalPages > 1 && (
                <Pagination
                  currentPage={clientPagination.page}
                  totalPages={clientPagination.totalPages}
                  onPageChange={setCurrentPage}
                  disabled={isLoading}
                />
              )}
            </div>
            <div className="flex-[2] flex items-center justify-end gap-2">
              <label htmlFor="perPage">{t('common.itemsPerPage')}:</label>
              <Select
                id="perPage"
                value={String(serversPerPage)}
                onChange={(nextValue) => setServersPerPage(Number(nextValue))}
                disabled={isLoading}
                size="sm"
                style={{ width: 70 }}
                options={SERVER_PAGE_SIZE_OPTIONS.map((n) => ({
                  value: String(n),
                  label: String(n),
                }))}
              />
            </div>
          </div>
        </>
      )}

      {editingServer && (
        <EditServerForm
          server={editingServer}
          initialTab={editingInitialTab}
          onEdit={() => {
            setEditingServer(null);
            setEditingInitialTab(undefined);
            triggerRefresh();
          }}
          onCancel={() => {
            setEditingServer(null);
            setEditingInitialTab(undefined);
          }}
        />
      )}
      {showMcpbUpload && (
        <McpbUploadForm
          onSuccess={() => {
            setShowMcpbUpload(false);
            triggerRefresh();
          }}
          onCancel={() => setShowMcpbUpload(false)}
        />
      )}
      {showQuickPaste && (
        <QuickPasteModal
          existingNames={allServers.map((server) => server.name)}
          onSuccess={triggerRefresh}
          onCancel={() => setShowQuickPaste(false)}
        />
      )}
      {showJsonImport && (
        <JSONImportForm
          onSuccess={() => {
            setShowJsonImport(false);
            triggerRefresh();
          }}
          onCancel={() => setShowJsonImport(false)}
        />
      )}
    </div>
  );
};

export default ServersPage;
