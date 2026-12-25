import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CopyTokenOption } from '@/types/copyToken';
import { Select } from './Select';

export type ClientAuthMode = 'bearer' | 'query' | 'none';

interface ClientConfigAuthOptionsProps {
  mode: ClientAuthMode;
  onModeChange: (mode: ClientAuthMode) => void;
  tokens: CopyTokenOption[];
  selectedTokenId: string;
  onSelectToken: (id: string) => void;
  onCreateNewToken: () => void;
}

export const ClientConfigAuthOptions: React.FC<ClientConfigAuthOptionsProps> = ({
  mode,
  onModeChange,
  tokens,
  selectedTokenId,
  onSelectToken,
  onCreateNewToken,
}) => {
  const { t } = useTranslation();

  const tabStyle = (active: boolean): React.CSSProperties => ({
    background: active ? 'var(--hub-surface)' : 'transparent',
    border: '1px solid ' + (active ? 'var(--hub-line)' : 'transparent'),
    color: active ? 'var(--hub-ink)' : 'var(--hub-ink-2)',
  });

  const tabClass =
    'px-2.5 py-1 rounded-md text-[12px] transition-colors hover:bg-[var(--hub-surface-hover)]';

  const options = tokens.map((item) => ({
    value: item.id,
    label: `${item.name}（${item.maskedPrefix}）`,
  }));

  return (
    <div className="space-y-2">
      <div className="text-[12px]" style={{ color: 'var(--hub-ink-2)' }}>
        {t('clientAuth.authLabel', { defaultValue: '鉴权方式' })}
      </div>
      <div className="flex flex-wrap gap-1">
        <button type="button" className={tabClass} style={tabStyle(mode === 'bearer')} onClick={() => onModeChange('bearer')}>
          {t('clientAuth.modeBearer', { defaultValue: 'Bearer 请求头（推荐）' })}
        </button>
        <button type="button" className={tabClass} style={tabStyle(mode === 'query')} onClick={() => onModeChange('query')}>
          {t('clientAuth.modeQuery', { defaultValue: 'URL 带 ?key= token' })}
        </button>
        <button type="button" className={tabClass} style={tabStyle(mode === 'none')} onClick={() => onModeChange('none')}>
          {t('clientAuth.modeNone', { defaultValue: '不含 token（占位符）' })}
        </button>
      </div>

      {mode !== 'none' && (
        <div className="space-y-1.5 pt-1">
          <div className="flex items-end gap-2 flex-wrap">
            <div className="flex-1 min-w-[200px]">
              <label className="block text-[12px] mb-1" style={{ color: 'var(--hub-ink-2)' }}>
                {t('clientAuth.selectToken', { defaultValue: '使用哪个 token' })}
              </label>
              <Select
                size="sm"
                value={selectedTokenId}
                onChange={onSelectToken}
                options={options}
                placeholder={t('clientAuth.autoCreate', { defaultValue: '复制时自动创建' })}
                aria-label={t('clientAuth.selectToken', { defaultValue: '使用哪个 token' })}
              />
            </div>
            <button type="button" className="hub-btn sm" onClick={onCreateNewToken}>
              {t('clientAuth.newTokenOnly', { defaultValue: '+ 新建 key' })}
            </button>
          </div>
          <p className="text-[12px] m-0" style={{ color: 'var(--hub-ink-3)' }}>
            {tokens.length === 0
              ? t('clientAuth.hintAutoCreate', { defaultValue: '当前没有可用 key，复制时会自动创建。' })
              : tokens.length === 1
                ? t('clientAuth.hintOne', { defaultValue: '当前 1 个可用 key，已自动选中。' })
                : t('clientAuth.hintMany', { count: tokens.length, defaultValue: `当前有 ${tokens.length} 个可用 key，可切换选择。` })}
          </p>
        </div>
      )}
    </div>
  );
};

export default ClientConfigAuthOptions;
