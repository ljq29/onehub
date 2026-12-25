import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EnvVar, GraphQLToolStats, OpenApiToolStats, ServerFormData } from '@/types';
import TagInput from '../ui/TagInput';
import { isValidServerName, SERVER_NAME_MAX_LENGTH, SERVER_NAME_PATTERN } from '../../utils/serverName';
import { parseSmartPasteInput } from '../../utils/smartPaste';
import { OPENAPI_STATS_WARN_TOKENS, formatBytes, formatTokens } from '../../utils/contextCost';
import type { ServerType } from '../../utils/serverFormUi';
import {
  ArgumentListEditor,
  FieldLabel,
  FORM_CONTROL_CLASS,
  FORM_TEXTAREA_CLASS,
  KeyValueListEditor,
  SectionCard,
  ServerTypeSelector,
} from './FormPrimitives';
import { GraphQLConnectionFields } from './GraphQLConnectionFields';

interface ConnectionSectionProps {
  formData: ServerFormData;
  setFormData: React.Dispatch<React.SetStateAction<ServerFormData>>;
  serverType: ServerType;
  onServerTypeChange: (type: ServerType) => void;
  canInstallStdio: boolean;
  canUseLocalFiles: boolean;
  isEdit: boolean;
  enforceNamePattern: boolean;
  tagSuggestions: string[];
  envVars: EnvVar[];
  onAddEnvVar: () => void;
  onEnvVarChange: (index: number, field: 'key' | 'value' | 'visible', value: string | boolean) => void;
  onRemoveEnvVar: (index: number) => void;
  headerVars: EnvVar[];
  onAddHeaderVar: () => void;
  onHeaderVarChange: (index: number, field: 'key' | 'value' | 'visible', value: string | boolean) => void;
  onRemoveHeaderVar: (index: number) => void;
  openApiSourcePresent: boolean;
  openApiStats: OpenApiToolStats | null;
  openApiStatsLoading: boolean;
  openApiStatsUnavailable: boolean;
  graphQLSourcePresent: boolean;
  graphQLStats: GraphQLToolStats | null;
  graphQLStatsLoading: boolean;
  graphQLStatsUnavailable: boolean;
  onFieldMutated: () => void;
  onSetEnvVars: React.Dispatch<React.SetStateAction<EnvVar[]>>;
  onSetHeaderVars: React.Dispatch<React.SetStateAction<EnvVar[]>>;
}

export const ConnectionSection: React.FC<ConnectionSectionProps> = ({
  formData,
  setFormData,
  serverType,
  onServerTypeChange,
  canInstallStdio,
  canUseLocalFiles,
  isEdit,
  enforceNamePattern,
  tagSuggestions,
  envVars,
  onAddEnvVar,
  onEnvVarChange,
  onRemoveEnvVar,
  headerVars,
  onAddHeaderVar,
  onHeaderVarChange,
  onRemoveHeaderVar,
  openApiSourcePresent,
  openApiStats,
  openApiStatsLoading,
  openApiStatsUnavailable,
  graphQLSourcePresent,
  graphQLStats,
  graphQLStatsLoading,
  graphQLStatsUnavailable,
  onFieldMutated,
  onSetEnvVars,
  onSetHeaderVars,
}) => {
  const { t } = useTranslation();
  const [quickInput, setQuickInput] = useState('');
  const [quickError, setQuickError] = useState('');
  const [quickMessage, setQuickMessage] = useState('');

  const applyQuickPaste = () => {
    try {
      const result = parseSmartPasteInput(quickInput, [formData.name].filter(Boolean));
      const first = result.items[0];
      if (!first) return;
      onServerTypeChange(first.type);
      setFormData((prev) => ({
        ...prev,
        type: first.type,
        displayName: first.displayName || prev.displayName || '',
        name: isValidServerName(first.name) ? first.name : '',
        command: first.config.command || '',
        args: first.config.args || [],
        url: first.config.url || '',
      }));
      onSetEnvVars(
        Object.entries(first.config.env || {}).map(([key, value]) => ({
          key,
          value: String(value),
        })),
      );
      onSetHeaderVars(
        Object.entries(first.config.headers || {}).map(([key, value]) => ({
          key,
          value: String(value),
        })),
      );
      onFieldMutated();
      setQuickError('');
      const repairedNote = result.repairedJson ? '（已自动修复 JSON 格式）' : '';
      const multiNote =
        result.items.length > 1
          ? `检测到 ${result.items.length} 个服务器，已填入第 1 个到表单；批量导入请用服务器页的“智能粘贴”按钮。`
          : `已自动填充命令、参数与环境变量，内部标识为 ${first.name}。`;
      setQuickMessage(`${repairedNote}${multiNote}`);
    } catch (error) {
      setQuickMessage('');
      setQuickError((error as Error).message || '解析失败');
    }
  };

  return (
    <div className="space-y-4">
      <SectionCard title={t('server.quickPasteTitle', '快速粘贴 / 自动填充')}>
        <div className="space-y-3">
          <textarea
            value={quickInput}
            onChange={(e) => setQuickInput(e.target.value)}
            rows={3}
            className={`${FORM_TEXTAREA_CLASS} font-mono text-xs`}
            placeholder={'支持 mcp.json、单个服务器 JSON（可带注释、尾逗号或不完整 JSON）或命令行\nnpx -y @playwright/mcp@latest --headless'}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="hub-btn primary"
              onClick={applyQuickPaste}
              disabled={!quickInput.trim()}
            >
              {t('server.quickPasteApply', '解析并填充')}
            </button>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {t('server.quickPasteHint', '可粘贴中文名称键名或 displayName，内部标识会自动生成')}
            </span>
          </div>
          {quickError && <p className="text-xs text-red-600 whitespace-pre-wrap">{quickError}</p>}
          {quickMessage && <p className="text-xs text-green-600">{quickMessage}</p>}
        </div>
      </SectionCard>

      <SectionCard title={t('server.sectionBasicInfo', 'Basic Info')}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="md:col-span-1">
            <FieldLabel htmlFor="server-display-name">{t('server.displayName', '显示名称')}</FieldLabel>
            <input
              type="text"
              name="displayName"
              id="server-display-name"
              value={formData.displayName || ''}
              onChange={(e) => {
                onFieldMutated();
                setFormData((prev) => ({ ...prev, displayName: e.target.value }));
              }}
              className={FORM_CONTROL_CLASS}
              placeholder={t('server.displayNamePlaceholder', '例如：网页搜索（支持中文）')}
              maxLength={128}
            />
          </div>

          <div className="md:col-span-1">
            <FieldLabel htmlFor="server-name">{t('server.name')}</FieldLabel>
            <input
              type="text"
              name="name"
              id="server-name"
              value={formData.name}
              onChange={(e) => {
                onFieldMutated();
                setFormData((prev) => ({ ...prev, name: e.target.value }));
              }}
              className={`${FORM_CONTROL_CLASS} hub-mono`}
              placeholder="留空则根据显示名称自动生成"
              pattern={enforceNamePattern ? SERVER_NAME_PATTERN.source : undefined}
              maxLength={enforceNamePattern ? SERVER_NAME_MAX_LENGTH : undefined}
              title={t('server.nameInvalid')}
            />
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              留空自动按显示名转拼音/下划线；直接输入中文也会自动转换
            </p>
          </div>

          <div className="md:col-span-1">
            <FieldLabel htmlFor="server-description">{t('server.description')}</FieldLabel>
            <input
              type="text"
              name="description"
              id="server-description"
              value={formData.description || ''}
              onChange={(e) => {
                onFieldMutated();
                setFormData((prev) => ({ ...prev, description: e.target.value }));
              }}
              className={FORM_CONTROL_CLASS}
              placeholder={t('server.descriptionPlaceholder')}
            />
          </div>

          <div className="md:col-span-3">
            <FieldLabel htmlFor="server-tags">{t('server.tags')}</FieldLabel>
            <TagInput
              id="server-tags"
              value={formData.tags ?? []}
              onChange={(tags) => {
                onFieldMutated();
                setFormData((prev) => ({ ...prev, tags }));
              }}
              suggestions={tagSuggestions}
              placeholder={t('server.tagsPlaceholder')}
            />
          </div>

          <div className="md:col-span-1">
            <FieldLabel htmlFor="server-repository-url">{t('server.repositoryUrl')}</FieldLabel>
            <input
              type="url"
              name="repositoryUrl"
              id="server-repository-url"
              value={formData.repositoryUrl || ''}
              onChange={(e) => {
                onFieldMutated();
                setFormData((prev) => ({ ...prev, repositoryUrl: e.target.value }));
              }}
              className={FORM_CONTROL_CLASS}
              placeholder={t('server.repositoryUrlPlaceholder')}
            />
          </div>

          <div className="md:col-span-1">
            <FieldLabel htmlFor="server-documentation-url">
              {t('server.documentationUrl')}
            </FieldLabel>
            <input
              type="url"
              name="documentationUrl"
              id="server-documentation-url"
              value={formData.documentationUrl || ''}
              onChange={(e) => {
                onFieldMutated();
                setFormData((prev) => ({ ...prev, documentationUrl: e.target.value }));
              }}
              className={FORM_CONTROL_CLASS}
              placeholder={t('server.documentationUrlPlaceholder')}
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard title={t('server.sectionConnection', 'Connection')}>
        <div>
          <FieldLabel>{t('server.type')}</FieldLabel>
          <ServerTypeSelector
            value={serverType}
            onChange={(nextType) => {
              onFieldMutated();
              onServerTypeChange(nextType);
            }}
            canInstallStdio={canInstallStdio}
          />
          {!canInstallStdio && (
            <p
              id="local-execution-permission"
              className="text-xs text-amber-700 dark:text-amber-300 mt-2"
            >
              {t('server.localExecutionRequiresAdmin')}
            </p>
          )}
        </div>

        <div className="pt-3 border-t border-[var(--hub-line-2)] space-y-4">
          {serverType === 'graphql' ? (
            <GraphQLConnectionFields
              formData={formData}
              setFormData={setFormData}
              canUseLocalFiles={canUseLocalFiles}
              headerVars={headerVars}
              onAddHeaderVar={onAddHeaderVar}
              onHeaderVarChange={onHeaderVarChange}
              onRemoveHeaderVar={onRemoveHeaderVar}
              graphQLSourcePresent={graphQLSourcePresent}
              graphQLStats={graphQLStats}
              graphQLStatsLoading={graphQLStatsLoading}
              graphQLStatsUnavailable={graphQLStatsUnavailable}
              isEdit={isEdit}
              onFieldMutated={onFieldMutated}
            />
          ) : serverType === 'openapi' ? (
            <>
              <div>
                <FieldLabel>{t('server.openapi.inputMode')}</FieldLabel>
                <div
                  role="radiogroup"
                  aria-label={t('server.openapi.inputMode')}
                  className="inline-flex p-0.5 rounded-lg"
                  style={{
                    border: '1px solid var(--hub-line)',
                    background: 'var(--hub-bg-2)',
                  }}
                >
                  {(
                    [
                      ['url', 'input-mode-url', t('server.openapi.inputModeUrl')],
                      ['schema', 'input-mode-schema', t('server.openapi.inputModeSchema')],
                    ] as const
                  ).map(([modeValue, inputId, label]) => {
                    const active = (formData.openapi?.inputMode || 'url') === modeValue;
                    return (
                      <label
                        key={modeValue}
                        htmlFor={inputId}
                        className="px-3 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors"
                        style={{
                          background: active ? 'var(--hub-surface)' : 'transparent',
                          color: active ? 'var(--hub-ink)' : 'var(--hub-ink-3)',
                          border: active
                            ? '1px solid var(--hub-line)'
                            : '1px solid transparent',
                        }}
                      >
                        <input
                          type="radio"
                          id={inputId}
                          name="inputMode"
                          value={modeValue}
                          checked={active}
                          onChange={() => {
                            onFieldMutated();
                            setFormData((prev) => ({
                              ...prev,
                              openapi: { ...prev.openapi!, inputMode: modeValue },
                            }));
                          }}
                          className="sr-only"
                        />
                        {label}
                      </label>
                    );
                  })}
                </div>
              </div>

              {(formData.openapi?.inputMode || 'url') === 'url' ? (
                <div>
                  <FieldLabel htmlFor="openapi-url" required>
                    {t('server.openapi.specUrl')}
                  </FieldLabel>
                  <input
                    type="url"
                    name="openapi-url"
                    id="openapi-url"
                    value={formData.openapi?.url || ''}
                    onChange={(e) => {
                      onFieldMutated();
                      setFormData((prev) => ({
                        ...prev,
                        openapi: { ...prev.openapi!, url: e.target.value },
                      }));
                    }}
                    className={`${FORM_CONTROL_CLASS} hub-mono`}
                    placeholder="https://api.example.com/openapi.json"
                    required
                    aria-required="true"
                  />
                </div>
              ) : (
                <div>
                  <FieldLabel htmlFor="openapi-schema" required>
                    {t('server.openapi.schema')}
                  </FieldLabel>
                  <textarea
                    name="openapi-schema"
                    id="openapi-schema"
                    rows={9}
                    value={formData.openapi?.schema || ''}
                    onChange={(e) => {
                      onFieldMutated();
                      setFormData((prev) => ({
                        ...prev,
                        openapi: { ...prev.openapi!, schema: e.target.value },
                      }));
                    }}
                    className={`${FORM_TEXTAREA_CLASS} hub-mono text-xs`}
                    placeholder={`{\n  "openapi": "3.1.0",\n  "info": { "title": "API", "version": "1.0.0" },\n  "servers": [{ "url": "https://api.example.com" }],\n  "paths": {}\n}`}
                    required
                    aria-required="true"
                  />
                  <p className="text-xs text-[var(--hub-ink-3)] mt-1">
                    {t('server.openapi.schemaHelp')}
                  </p>
                </div>
              )}

              {!isEdit && openApiSourcePresent && (
                <div
                  className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs dark:border-blue-900/70 dark:bg-blue-950/30"
                  aria-live="polite"
                >
                  {openApiStatsLoading ? (
                    <p className="text-blue-700 dark:text-blue-300">
                      {t('server.openapi.statsMeasuring')}
                    </p>
                  ) : openApiStats ? (
                    <>
                      <p className="font-medium text-blue-900 dark:text-blue-100">
                        {t('server.openapi.statsSummary', {
                          toolCount: openApiStats.toolCount,
                          bytes: formatBytes(openApiStats.definitionsBytes),
                          tokens: formatTokens(openApiStats.estimatedTokens),
                        })}
                      </p>
                      {openApiStats.estimatedTokens >= OPENAPI_STATS_WARN_TOKENS && (
                        <p className="mt-1 text-amber-700 dark:text-amber-300">
                          {t('server.openapi.statsWarning')}
                        </p>
                      )}
                    </>
                  ) : openApiStatsUnavailable ? (
                    <p className="text-[var(--hub-ink-2)]">{t('server.openapi.statsUnavailable')}</p>
                  ) : null}
                </div>
              )}

              <KeyValueListEditor
                label={t('server.headers')}
                addLabel={t('server.addHeader', 'Add header')}
                visibilityLabel={t('server.valueVisible')}
                savedValuePlaceholder={t('server.valueSaved')}
                visibleAfterSavePlaceholder={t('server.valueVisibleAfterSave')}
                items={headerVars}
                onAdd={() => {
                  onFieldMutated();
                  onAddHeaderVar();
                }}
                onChange={(index, field, value) => {
                  onFieldMutated();
                  onHeaderVarChange(index, field, value);
                }}
                onRemove={(index) => {
                  onFieldMutated();
                  onRemoveHeaderVar(index);
                }}
                presetKind="header"
                keyPlaceholder="Authorization"
                valuePlaceholder="Bearer token..."
                getRemoveAriaLabel={(index) =>
                  t('server.removeHeader', { index, defaultValue: `Remove header ${index}` })
                }
              />
            </>
          ) : serverType === 'sse' || serverType === 'streamable-http' ? (
            <>
              <div>
                <FieldLabel htmlFor="server-url" required>
                  {t('server.url')}
                </FieldLabel>
                <input
                  type="url"
                  name="url"
                  id="server-url"
                  value={formData.url}
                  onChange={(e) => {
                    onFieldMutated();
                    setFormData((prev) => ({ ...prev, url: e.target.value }));
                  }}
                  className={`${FORM_CONTROL_CLASS} hub-mono`}
                  placeholder={
                    serverType === 'streamable-http'
                      ? 'http://localhost:3000/mcp'
                      : 'http://localhost:3000/sse'
                  }
                  required
                  aria-required="true"
                />
              </div>

              <KeyValueListEditor
                label={t('server.headers')}
                addLabel={t('server.addHeader', 'Add header')}
                visibilityLabel={t('server.valueVisible')}
                savedValuePlaceholder={t('server.valueSaved')}
                visibleAfterSavePlaceholder={t('server.valueVisibleAfterSave')}
                items={headerVars}
                onAdd={() => {
                  onFieldMutated();
                  onAddHeaderVar();
                }}
                onChange={(index, field, value) => {
                  onFieldMutated();
                  onHeaderVarChange(index, field, value);
                }}
                onRemove={(index) => {
                  onFieldMutated();
                  onRemoveHeaderVar(index);
                }}
                presetKind="header"
                keyPlaceholder="Authorization"
                valuePlaceholder="Bearer token..."
                getRemoveAriaLabel={(index) =>
                  t('server.removeHeader', { index, defaultValue: `Remove header ${index}` })
                }
              />

              <KeyValueListEditor
                label={t('server.envVars')}
                addLabel={t('server.addEnvVar', 'Add variable')}
                visibilityLabel={t('server.valueVisible')}
                savedValuePlaceholder={t('server.valueSaved')}
                visibleAfterSavePlaceholder={t('server.valueVisibleAfterSave')}
                items={envVars}
                onAdd={() => {
                  onFieldMutated();
                  onAddEnvVar();
                }}
                onChange={(index, field, value) => {
                  onFieldMutated();
                  onEnvVarChange(index, field, value);
                }}
                onRemove={(index) => {
                  onFieldMutated();
                  onRemoveEnvVar(index);
                }}
                keyPlaceholder={t('server.key')}
                valuePlaceholder={t('server.value')}
                getRemoveAriaLabel={(index) =>
                  t('server.removeEnvVar', { index, defaultValue: `Remove variable ${index}` })
                }
                separator="="
                presetKind="env"
              />
            </>
          ) : (
            <>
              <div>
                <FieldLabel htmlFor="server-command" required>
                  {t('server.command')}
                </FieldLabel>
                <input
                  type="text"
                  name="command"
                  id="server-command"
                  value={formData.command}
                  onChange={(e) => {
                    onFieldMutated();
                    setFormData((prev) => ({ ...prev, command: e.target.value }));
                  }}
                  className={`${FORM_CONTROL_CLASS} hub-mono`}
                  placeholder="npx"
                  required
                  aria-required="true"
                />
              </div>

              <ArgumentListEditor
                label={t('server.arguments')}
                hint={t('server.argumentsHint')}
                addLabel={t('server.addArgument')}
                args={formData.args || []}
                presetKind="arg"
                onAdd={() => {
                  onFieldMutated();
                  setFormData((prev) => ({ ...prev, args: [...(prev.args || []), ''] }));
                }}
                onChange={(index, value) => {
                  onFieldMutated();
                  setFormData((prev) => ({
                    ...prev,
                    args: prev.args?.map((item, i) => (i === index ? value : item)),
                  }));
                }}
                onRemove={(index) => {
                  onFieldMutated();
                  setFormData((prev) => ({
                    ...prev,
                    args: prev.args?.filter((_, i) => i !== index),
                  }));
                }}
                getItemAriaLabel={(index) => t('server.argumentLabel', { index })}
                getRemoveAriaLabel={(index) => t('server.removeArgument', { index })}
              />

              <KeyValueListEditor
                label={t('server.envVars')}
                addLabel={t('server.addEnvVar', 'Add variable')}
                visibilityLabel={t('server.valueVisible')}
                savedValuePlaceholder={t('server.valueSaved')}
                visibleAfterSavePlaceholder={t('server.valueVisibleAfterSave')}
                items={envVars}
                onAdd={() => {
                  onFieldMutated();
                  onAddEnvVar();
                }}
                onChange={(index, field, value) => {
                  onFieldMutated();
                  onEnvVarChange(index, field, value);
                }}
                onRemove={(index) => {
                  onFieldMutated();
                  onRemoveEnvVar(index);
                }}
                keyPlaceholder={t('server.key')}
                valuePlaceholder={t('server.value')}
                getRemoveAriaLabel={(index) =>
                  t('server.removeEnvVar', { index, defaultValue: `Remove variable ${index}` })
                }
                separator="="
                presetKind="env"
              />
            </>
          )}
        </div>
      </SectionCard>
    </div>
  );
};
