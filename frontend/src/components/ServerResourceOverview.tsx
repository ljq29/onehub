import React from 'react';
import { Box, Cpu, Database, Globe, HardDrive, Server as ServerIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ServerResourceOverviewData } from '@/types';

export const MemoryBar: React.FC<{ pct: number; width?: number; tone?: 'ok' | 'warn' }> = ({
  pct,
  width = 64,
  tone = 'ok',
}) => (
  <span
    style={{
      display: 'inline-block',
      width,
      height: 5,
      borderRadius: 999,
      background: 'var(--hub-line-2)',
      overflow: 'hidden',
      flexShrink: 0,
      verticalAlign: 'middle',
    }}
    title={`${pct.toFixed(1)}%`}
  >
    <span
      style={{
        display: 'block',
        width: `${Math.min(100, Math.max(2, pct))}%`,
        height: '100%',
        background: tone === 'warn' ? 'var(--hub-warn)' : 'var(--hub-ok)',
        borderRadius: 999,
      }}
    />
  </span>
);

const formatGiB = (mb: number): string => {
  const gib = mb / 1024;
  return gib >= 10 ? gib.toFixed(1) : gib.toFixed(2);
};

const formatLimitGiB = (mb: number): string => {
  const gib = mb / 1024;
  return Number.isInteger(gib) ? gib.toFixed(0) : gib.toFixed(1);
};

const EMPTY_OVERVIEW: ServerResourceOverviewData = {
  sandbox: { count: 0, running: 0, memUsedMb: 0, memLimitMb: 0, memPct: 0, cpuPct: 0, pids: 0 },
  local: { count: 0, memUsedMb: null, memLimitMb: null, memPct: null, cpuPct: null, pids: null },
  remote: { count: 0, online: 0, offline: 0 },
  storage: {},
};

interface ServerResourceOverviewProps {
  overview: ServerResourceOverviewData | null;
}

const ServerResourceOverview: React.FC<ServerResourceOverviewProps> = ({ overview }) => {
  const { t } = useTranslation();
  const isPlaceholder = !overview;
  const { sandbox, local, remote, storage } = overview ?? EMPTY_OVERVIEW;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-4" aria-busy={isPlaceholder}>
      <div className="hub-card p-3.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[12px] font-medium inline-flex items-center gap-1.5" style={{ color: 'var(--hub-ink-2)' }}>
            <Box size={13} aria-hidden="true" /> {t('resourceOverview.sandboxTitle', { defaultValue: '沙箱容器（DinD）' })}
          </span>
          <span className="hub-tag accent" style={{ fontSize: 10.5 }}>{t('server.resourceOverviewContainerBadge', { defaultValue: '容器' })}</span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="hub-mono hub-num text-[20px] font-semibold" style={{ color: 'var(--hub-ink)' }}>{isPlaceholder ? '—' : sandbox.count}</span>
          <span className="text-[12px]" style={{ color: 'var(--hub-ink-3)' }}>{t('resourceOverview.runningCount', { defaultValue: '个运行中' })}</span>
        </div>
        <div className="mt-2 text-[11.5px] hub-mono" style={{ color: 'var(--hub-ink-2)' }}>
          <div className="flex items-center justify-between gap-2">
            <span>
              {t('resourceOverview.memory', { defaultValue: '内存' })}{' '}
              {isPlaceholder ? '—' : `${formatGiB(sandbox.memUsedMb)} / ${formatLimitGiB(sandbox.memLimitMb)} GiB`}
            </span>
            <span style={{ color: 'var(--hub-ink-3)' }}>{isPlaceholder ? '—' : `${sandbox.memPct}%`}</span>
          </div>
          <div className="mt-1"><MemoryBar pct={isPlaceholder ? 0 : sandbox.memPct} width={210} /></div>
          <div className="mt-1.5 flex items-center gap-3" style={{ color: 'var(--hub-ink-3)' }}>
            <span><Cpu size={10} className="inline mr-1" />{isPlaceholder ? '—' : `${sandbox.cpuPct}%`}</span>
            <span>{t('resourceOverview.processes', { defaultValue: '进程' })} {isPlaceholder ? '—' : sandbox.pids}</span>
          </div>
        </div>
      </div>

      <div className="hub-card p-3.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[12px] font-medium inline-flex items-center gap-1.5" style={{ color: 'var(--hub-ink-2)' }}>
            <ServerIcon size={13} aria-hidden="true" /> {t('resourceOverview.localTitle', { defaultValue: '本地 stdio 服务' })}
          </span>
          <span className="hub-tag muted" style={{ fontSize: 10.5 }}>{t('server.resourceOverviewLocalBadge', { defaultValue: '本机' })}</span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="hub-mono hub-num text-[20px] font-semibold" style={{ color: 'var(--hub-ink)' }}>{isPlaceholder ? '—' : local.count}</span>
          <span className="text-[12px]" style={{ color: 'var(--hub-ink-3)' }}>{t('resourceOverview.localCount', { defaultValue: '个本地服务' })}</span>
        </div>
        <div className="mt-2 text-[11.5px] hub-mono" style={{ color: 'var(--hub-ink-2)' }}>
          <div className="flex items-center justify-between gap-2">
            <span>
              {t('resourceOverview.hubContainer', { defaultValue: 'Hub 容器' })}{' '}
              {isPlaceholder ? '—' : `${local.memUsedMb !== null ? local.memUsedMb : '—'}${local.memLimitMb !== null ? ` / ${local.memLimitMb}` : ''} MiB`}
            </span>
            {!isPlaceholder && local.memPct !== null && <span style={{ color: 'var(--hub-ink-3)' }}>{local.memPct}%</span>}
          </div>
          <div className="mt-1"><MemoryBar pct={local.memPct ?? 0} width={210} /></div>
          <div className="mt-1.5 flex items-center gap-3" style={{ color: 'var(--hub-ink-3)' }}>
            <span>
              <Cpu size={10} className="inline mr-1" />
              {local.cpuPct !== null ? `${local.cpuPct}% Hub` : '—'}
            </span>
            <span>{t('resourceOverview.processes', { defaultValue: '进程' })} {local.pids ?? '—'}</span>
          </div>
        </div>
      </div>

      <div className="hub-card p-3.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[12px] font-medium inline-flex items-center gap-1.5" style={{ color: 'var(--hub-ink-2)' }}>
            <Globe size={13} aria-hidden="true" /> {t('resourceOverview.remoteTitle', { defaultValue: '远端 HTTP 服务' })}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="hub-mono hub-num text-[20px] font-semibold" style={{ color: 'var(--hub-ink)' }}>{isPlaceholder ? '—' : remote.count}</span>
          <span className="text-[12px]" style={{ color: 'var(--hub-ink-3)' }}>{t('resourceOverview.remoteCount', { defaultValue: '个远端服务' })}</span>
        </div>
        <div className="mt-2 text-[11.5px]" style={{ color: 'var(--hub-ink-3)' }}>
          <div>{t('resourceOverview.remoteNote', { defaultValue: '不占用本地容器 / 沙箱资源' })}</div>
          <div className="mt-1.5 flex items-center gap-3">
            <span style={{ color: 'var(--hub-ok)' }}>{t('status.online', { defaultValue: '在线' })} {isPlaceholder ? '—' : remote.online}</span>
            <span style={{ color: 'var(--hub-err)' }}>{t('resourceOverview.retry', { defaultValue: '重试' })} {isPlaceholder ? '—' : remote.offline}</span>
          </div>
        </div>
      </div>

      <div className="hub-card p-3.5">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[12px] font-medium inline-flex items-center gap-1.5" style={{ color: 'var(--hub-ink-2)' }}>
            <Database size={13} aria-hidden="true" /> {t('resourceOverview.storageTitle', { defaultValue: '沙箱存储' })}
          </span>
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="hub-mono hub-num text-[20px] font-semibold" style={{ color: 'var(--hub-ink)' }}>
            {isPlaceholder ? '—' : storage.imageGb !== undefined ? `${storage.imageGb} GB` : '—'}
          </span>
          <span className="text-[12px]" style={{ color: 'var(--hub-ink-3)' }}>{t('resourceOverview.sandboxImage', { defaultValue: '沙箱镜像' })}</span>
        </div>
        <div className="mt-2 text-[11.5px] hub-mono" style={{ color: 'var(--hub-ink-2)' }}>
          <div>
            {t('resourceOverview.cacheVolumes', { defaultValue: '缓存卷' })}{' '}
            {storage.volumesMb !== undefined && !isPlaceholder ? `${storage.volumesMb} MB` : '—'}
          </div>
          <div className="mt-1.5 flex items-center gap-2" style={{ color: 'var(--hub-ink-3)' }}>
            <HardDrive size={11} aria-hidden="true" /> {t('resourceOverview.persistentNote', { defaultValue: '每个服务独立持久化卷' })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ServerResourceOverview;
