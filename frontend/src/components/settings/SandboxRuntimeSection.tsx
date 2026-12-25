import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Boxes } from 'lucide-react';
import { PermissionChecker } from '@/components/PermissionChecker';
import { PERMISSIONS } from '@/constants/permissions';
import { useRuntimeSettings, useSettingsActions } from '@/hooks/useSettingsData';
import { useSettingsDraft } from '@/hooks/useSettingsDraft';
import type { StdioRuntimeSettings } from '@/types';
import { apiGet } from '@/utils/fetchInterceptor';
import { Select } from '@/components/ui/Select';
import {
  SettingsCard,
  SettingsRow,
  SettingsSaveBar,
  SettingsStatusBadge,
  SettingsToggleRow,
  settingsInputClass,
} from './SettingsPrimitives';

type FormValues = {
  defaultMode: string;
  enabled: string;
  fallbackToLocalOnPoolOffline: string;
  defaultImage: string;
  defaultMemoryMb: string;
  defaultCpus: string;
  pidsLimit: string;
  startTimeoutMs: string;
  maxMemoryMb: string;
};

interface PoolRunnerView {
  runnerId: string;
  baseUrl: string;
  online: boolean;
  draining: boolean;
  activeProcesses: number;
  activePersonalProcesses: number;
  capacityTotal: number;
  lastSeenAgoMs: number;
}

const SandboxRuntimeSection: React.FC<{
  highlightedSection?: string | null;
  onDirtyChange?: (sectionId: string, dirty: boolean) => void;
}> = ({ highlightedSection, onDirtyChange }) => {
  const { t } = useTranslation();
  const { stdioRuntimeConfig, generalSandboxConfigured, initialLoading } = useRuntimeSettings();
  const { isSectionSaving, updateStdioRuntimeConfigBatch } = useSettingsActions();

  const [poolRunners, setPoolRunners] = useState<PoolRunnerView[]>([]);
  const [poolLoading, setPoolLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const remoteForm = useMemo<FormValues>(
    () => ({
      defaultMode:
        stdioRuntimeConfig.defaultMode || (generalSandboxConfigured ? 'shared' : 'local'),
      enabled: String(stdioRuntimeConfig.enabled ?? true),
      fallbackToLocalOnPoolOffline: String(stdioRuntimeConfig.fallbackToLocalOnPoolOffline ?? true),
      defaultImage: stdioRuntimeConfig.defaultImage || '',
      defaultMemoryMb: String(stdioRuntimeConfig.defaultMemoryMb ?? 512),
      defaultCpus: String(stdioRuntimeConfig.defaultCpus ?? 1),
      pidsLimit: String(stdioRuntimeConfig.pidsLimit ?? 256),
      startTimeoutMs: String(stdioRuntimeConfig.startTimeoutMs ?? 60000),
      maxMemoryMb: String(stdioRuntimeConfig.maxMemoryMb ?? 0),
    }),
    [stdioRuntimeConfig, generalSandboxConfigured],
  );

  const draft = useSettingsDraft(remoteForm);
  const saving = isSectionSaving('stdioRuntime');
  const busy = initialLoading || saving;

  useEffect(() => {
    onDirtyChange?.('sandbox-runtime', draft.dirty);
    return () => onDirtyChange?.('sandbox-runtime', false);
  }, [draft.dirty, onDirtyChange]);

  const fetchPools = async () => {
    setPoolLoading(true);
    try {
      const resp = await apiGet<{ success: boolean; data?: { runners?: PoolRunnerView[] } }>(
        '/shared-pool/runners',
      );
      if (resp?.success && Array.isArray(resp.data?.runners)) {
        setPoolRunners(resp.data!.runners!);
      }
    } catch {
      // Pool status is informational only.
    } finally {
      setPoolLoading(false);
    }
  };

  useEffect(() => {
    void fetchPools();
    const timer = window.setInterval(() => {
      if (!document.hidden) void fetchPools();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const modeOptions = generalSandboxConfigured
    ? [
        { value: 'sandbox', label: t('server.sandboxModeEnabled', '隔离沙箱') },
        { value: 'general', label: t('server.sandboxModeGeneral', '通用沙箱') },
        { value: 'shared', label: t('server.sandboxModeShared', '共用容器') },
      ]
    : [
        { value: 'sandbox', label: t('server.sandboxModeEnabled', '隔离沙箱') },
        { value: 'general', label: t('server.sandboxModeGeneral', '通用沙箱') },
        { value: 'local', label: t('server.sandboxModeLocal', '本机容器') },
      ];

  const handleSave = async () => {
    const nextErrors: Record<string, string> = {};
    const updates: Partial<StdioRuntimeSettings> = {};
    const checkInt = (key: keyof FormValues, field: keyof StdioRuntimeSettings, min: number, max: number, required: boolean) => {
      if (!(key in draft.dirtyFields)) return;
      const raw = String(draft.values[key]).trim();
      if (!raw && !required) return;
      const n = Number(raw);
      if (!raw || (key !== 'defaultCpus' && !Number.isInteger(n)) || n < min || n > max) {
        nextErrors[key] = `${min} - ${max}`;
        return;
      }
      (updates as Record<string, unknown>)[field] = n;
    };

    if ('defaultMode' in draft.dirtyFields) updates.defaultMode = draft.values.defaultMode as StdioRuntimeSettings['defaultMode'];
    if ('enabled' in draft.dirtyFields) updates.enabled = draft.values.enabled === 'true';
    if ('fallbackToLocalOnPoolOffline' in draft.dirtyFields) {
      updates.fallbackToLocalOnPoolOffline = draft.values.fallbackToLocalOnPoolOffline === 'true';
    }
    if ('defaultImage' in draft.dirtyFields) {
      updates.defaultImage = draft.values.defaultImage.trim() || undefined;
    }
    checkInt('defaultMemoryMb', 'defaultMemoryMb', 32, 65536, true);
    checkInt('defaultCpus', 'defaultCpus', 0.1, 64, true);
    checkInt('pidsLimit', 'pidsLimit', 16, 65536, true);
    checkInt('startTimeoutMs', 'startTimeoutMs', 1000, 600000, true);
    checkInt('maxMemoryMb', 'maxMemoryMb', 0, 1048576, false);

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    const ok = await updateStdioRuntimeConfigBatch(updates);
    if (ok) draft.discard();
  };

  return (
    <PermissionChecker permissions={PERMISSIONS.SETTINGS_SYSTEM_CONFIG}>
      <div className="space-y-4">
        <SettingsCard
          id="sandbox-runtime"
          title={t('settings.sandboxRuntimeTitle', '沙箱与容器运行模式')}
          description={t(
            'settings.sandboxRuntimeDescription',
            '管理 stdio MCP 的全局默认运行位置与容器资源参数。保存后跟随全局默认的运行中服务会在后台分批重连。',
          )}
          icon={<Boxes size={15} />}
          badge={<SettingsStatusBadge active={draft.values.enabled === 'true'} />}
          dirty={draft.dirty}
          highlighted={highlightedSection === 'sandbox-runtime'}
          collapsible={false}
        >
          <div className="space-y-3">
            <SettingsToggleRow
              id="stdioRuntimeEnabled"
              label={t('settings.sandboxRuntimeEnabled', '启用容器运行模式（隔离沙箱 / 通用沙箱 / 共用容器）')}
              description={t(
                'settings.sandboxRuntimeEnabledDesc',
                '关闭后所有 stdio 服务（包括显式选择了沙箱的服务）都会在本机容器内运行。',
              )}
              checked={draft.values.enabled === 'true'}
              onCheckedChange={(v) => draft.setField('enabled', String(v))}
            />

            <SettingsRow
              label={t('settings.sandboxDefaultMode', '全局默认运行位置')}
              description={t(
                'settings.sandboxDefaultModeDesc',
                generalSandboxConfigured
                  ? '已检测到 Stack 中的 GeneralSandbox（MCP_GENERAL_SANDBOX），可选隔离沙箱 / 通用沙箱 / 共用容器。单服务显式选择会覆盖此默认值。'
                  : '未在 Stack 中配置 GeneralSandbox（MCP_GENERAL_SANDBOX），可选隔离沙箱 / 通用沙箱 / 本机容器。',
              )}
            >
              <Select
                aria-label={t('settings.sandboxDefaultMode', '全局默认运行位置')}
                value={draft.values.defaultMode}
                onChange={(v) => draft.setField('defaultMode', v)}
                options={modeOptions}
                className="w-full max-w-sm"
              />
            </SettingsRow>

            <SettingsToggleRow
              id="stdioRuntimePoolFallback"
              label={t('settings.sandboxPoolFallback', '共用池离线时自动回退本机容器')}
              description={t(
                'settings.sandboxPoolFallbackDesc',
                '开启后，当共用容器暂时无在线健康池时自动临时回退本机容器并在卡片上提示回退原因；关闭时直接报错而不回退。',
              )}
              checked={draft.values.fallbackToLocalOnPoolOffline === 'true'}
              onCheckedChange={(v) => draft.setField('fallbackToLocalOnPoolOffline', String(v))}
            />

            <div className="rounded-lg border border-[var(--hub-line)] bg-[var(--hub-bg-2)] px-3.5 py-3 text-xs leading-relaxed text-[var(--hub-ink-2)]">
              {t(
                'settings.sandboxFallbackRulesNote',
                '提示：开启文件暂存（staging）、配置 proxychains 代理或要求 stdio 安装授权（owner grant）的服务仍会自动在本机容器内运行，以保证文件目录、代理与权限复查不被绕过。带个人凭据模板的服务可在三种容器模式下运行（按用户分配独立 Linux UID 隔离）。',
              )}
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
              <SettingsRow
                label={t('settings.sandboxDefaultImage', '默认沙箱/Agent 镜像')}
                error={errors.defaultImage}
              >
                <input
                  className={settingsInputClass}
                  value={draft.values.defaultImage}
                  placeholder="ghcr.io/ljq29/onehub-sandbox:latest"
                  onChange={(e) => draft.setField('defaultImage', e.target.value)}
                />
              </SettingsRow>
              <SettingsRow label={t('settings.sandboxDefaultMem', '默认内存限制 (MiB)')} error={errors.defaultMemoryMb}>
                <input
                  type="number"
                  className={settingsInputClass}
                  value={draft.values.defaultMemoryMb}
                  onChange={(e) => draft.setField('defaultMemoryMb', e.target.value)}
                />
              </SettingsRow>
              <SettingsRow label={t('settings.sandboxDefaultCpus', '默认 CPU 限制（核）')} error={errors.defaultCpus}>
                <input
                  type="number"
                  step="0.1"
                  className={settingsInputClass}
                  value={draft.values.defaultCpus}
                  onChange={(e) => draft.setField('defaultCpus', e.target.value)}
                />
              </SettingsRow>
              <SettingsRow label={t('settings.sandboxPids', 'Pids 上限')} error={errors.pidsLimit}>
                <input
                  type="number"
                  className={settingsInputClass}
                  value={draft.values.pidsLimit}
                  onChange={(e) => draft.setField('pidsLimit', e.target.value)}
                />
              </SettingsRow>
              <SettingsRow label={t('settings.sandboxStartTimeout', '启动超时 (ms)')} error={errors.startTimeoutMs}>
                <input
                  type="number"
                  className={settingsInputClass}
                  value={draft.values.startTimeoutMs}
                  onChange={(e) => draft.setField('startTimeoutMs', e.target.value)}
                />
              </SettingsRow>
              <SettingsRow label={t('settings.sandboxMaxMemBudget', '概览内存预算 (MiB, 0=自动)')} error={errors.maxMemoryMb}>
                <input
                  type="number"
                  className={settingsInputClass}
                  value={draft.values.maxMemoryMb}
                  onChange={(e) => draft.setField('maxMemoryMb', e.target.value)}
                />
              </SettingsRow>
            </div>
          </div>

          <SettingsSaveBar
            dirty={draft.dirty}
            saving={saving}
            disabled={busy}
            onSave={handleSave}
            onDiscard={() => {
              setErrors({});
              draft.discard();
            }}
          />
        </SettingsCard>

        <SettingsCard
          id="shared-pool-runners"
          title={t('settings.sharedPoolListTitle', '共用池自发现状态')}
          description={t(
            'settings.sharedPoolListDescription',
            '运行中的 Pool 容器每 10 秒向 Hub 发送一次心跳自动注册；超过 45 秒无心跳的池会被标记离线。',
          )}
          icon={<Boxes size={15} />}
          badge={
            <span className="text-xs text-[var(--hub-ink-3)]">
              {poolRunners.filter((r) => r.online).length} / {poolRunners.length}
            </span>
          }
          collapsible={false}
        >
          {poolRunners.length === 0 ? (
            <p className="text-xs text-[var(--hub-ink-3)]">
              {poolLoading
                ? t('common.loading', '加载中…')
                : t('settings.sharedPoolEmpty', '暂未发现共用池实例。')}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[var(--hub-ink-3)]">
                  <tr className="border-b border-[var(--hub-line)]">
                    <th className="py-2 pr-3">{t('settings.poolColRunner', 'Runner')}</th>
                    <th className="py-2 pr-3">{t('settings.poolColStatus', '状态')}</th>
                    <th className="py-2 pr-3">{t('settings.poolColProcesses', '活跃进程（个人）')}</th>
                    <th className="py-2 pr-3">{t('settings.poolColCapacity', '容量上限')}</th>
                    <th className="py-2">{t('settings.poolColHeartbeat', '最近心跳')}</th>
                  </tr>
                </thead>
                <tbody>
                  {poolRunners.map((r) => (
                    <tr key={r.runnerId} className="border-b border-[var(--hub-line-2)] last:border-0">
                      <td className="py-2 pr-3 font-mono">
                        <div>{r.runnerId.slice(0, 12)}</div>
                        <div className="text-[11px] text-[var(--hub-ink-3)]">{r.baseUrl}</div>
                      </td>
                      <td className="py-2 pr-3">
                        {r.online ? (
                          <span className="text-emerald-600">
                            {r.draining ? t('settings.poolDraining', '排空中') : t('settings.poolOnline', '在线')}
                          </span>
                        ) : (
                          <span className="text-[var(--hub-ink-3)]">{t('settings.poolOffline', '离线')}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono">
                        {r.activeProcesses} ({r.activePersonalProcesses})
                      </td>
                      <td className="py-2 pr-3 font-mono">{r.capacityTotal}</td>
                      <td className="py-2 font-mono">{Math.round(r.lastSeenAgoMs / 1000)}s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-3">
            <button type="button" className="hub-btn sm" onClick={() => void fetchPools()}>
              {t('common.refresh', '刷新')}
            </button>
          </div>
        </SettingsCard>
      </div>
    </PermissionChecker>
  );
};

export default SandboxRuntimeSection;
