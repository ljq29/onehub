import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import EndpointCopyMenu from '@/components/ui/EndpointCopyMenu';
import { Copy } from 'lucide-react';
import { CopyTokenPickerDialog } from '@/components/ui/CopyTokenPickerDialog';
import { ServerTokenConfigDialog } from '@/components/ServerTokenConfigDialog';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/AuthContext';
import { copyText } from '@/utils/clipboard';
import { useSpaceCopyTokens, type SpaceTokenScope } from '@/hooks/useSpaceCopyTokens';

interface EndpointShareCellProps {
  label: string;
  endpointUrl: string;
  prefix: string;
  openapiUrl?: string;
  scope: SpaceTokenScope;
}

export const EndpointShareCell: React.FC<EndpointShareCellProps> = ({
  label,
  endpointUrl,
  prefix,
  openapiUrl,
  scope,
}) => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { auth } = useAuth();
  const { tokens, loadTokens, resolveToken, createTokenKey } = useSpaceCopyTokens(scope);
  const [tokenCopyBusy, setTokenCopyBusy] = useState(false);
  const [pickerMode, setPickerMode] = useState<'key-url' | 'bearer-json' | null>(null);
  const [initialPickerId, setInitialPickerId] = useState('');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const lockRef = useRef(false);

  const rememberKey = `onehub:copy-token-choice:${auth.user?.username || 'default'}`;

  const buildSnippet = (mode: 'key-url' | 'bearer-json', token: string): string => {
    if (mode === 'key-url') return `${endpointUrl}?key=${token}`;
    return JSON.stringify(
      { mcpServers: { [label]: { url: endpointUrl, headers: { Authorization: `Bearer ${token}` } } } },
      null,
      2,
    );
  };

  const startTokenCopy = async (mode: 'key-url' | 'bearer-json') => {
    if (lockRef.current) return;
    lockRef.current = true;
    setTokenCopyBusy(true);
    try {
      const keys = await loadTokens();
      if (keys.length === 0) {
        const created = await createTokenKey();
        const ok = await copyText(buildSnippet(mode, created.token));
        if (!ok) throw new Error(t('common.copyFailed'));
        showToast(t('serverCopy.autoCreatedAndCopied', { name: created.name }), 'success');
        return;
      }
      if (keys.length === 1) {
        const token = await resolveToken(keys[0].id);
        const ok = await copyText(buildSnippet(mode, token));
        if (!ok) throw new Error(t('common.copyFailed'));
        showToast(t('serverCopy.copiedWithKey', { name: keys[0].name }), 'success');
        return;
      }
      const savedId = localStorage.getItem(rememberKey) || '';
      setInitialPickerId(keys.some((item) => item.id === savedId) ? savedId : keys[0].id);
      setPickerMode(mode);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('common.copyFailed'), 'error');
    } finally {
      lockRef.current = false;
      setTokenCopyBusy(false);
    }
  };

  const openTemplates = async () => {
    try {
      await loadTokens();
      setTemplatesOpen(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('common.copyFailed'), 'error');
    }
  };

  const pickerLabel =
    pickerMode === 'key-url'
      ? t('copyMenu.keyUrl', { defaultValue: '复制 URL（带 ?key= token）' })
      : t('copyMenu.bearerConfig', { defaultValue: '复制通用 mcp.json（Bearer）' });

  return (
    <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full w-full [&_.relative.inline-flex]:w-full [&_.relative.inline-flex]:min-w-0 [&_.relative.inline-flex]:max-w-full" onClick={(e) => e.stopPropagation()}>
      <EndpointCopyMenu
        url={endpointUrl}
        label={label}
        prefix={prefix}
        busy={tokenCopyBusy}
        onCopyUrl={async () => {
          const ok = await copyText(endpointUrl);
          if (!ok) showToast(t('common.copyFailed'), 'error');
          else showToast(t('common.copySuccess'), 'success');
        }}
        onCopyKeyUrl={() => startTokenCopy('key-url')}
        onCopyBearerConfig={() => startTokenCopy('bearer-json')}
        onOpenTemplates={openTemplates}
      />
      {openapiUrl ? (
        <div className="hub-endpoint" style={{ height: 26 }}>
          <div className="hub-endpoint-label">/openapi/</div>
          <div className="hub-endpoint-url" title={openapiUrl} style={{ maxWidth: 180 }}>
            {(() => {
              try {
                return new URL(openapiUrl).pathname.replace(/^\/openapi\//, '');
              } catch {
                return openapiUrl;
              }
            })()}
          </div>
          <button
            type="button"
            className="hub-endpoint-copy"
            aria-label={t('common.copyOpenApiUrl', { defaultValue: '复制 OpenAPI 地址' })}
            title={t('common.copyOpenApiUrl', { defaultValue: '复制 OpenAPI 地址' })}
            onClick={(e) => {
              e.stopPropagation();
              void copyText(openapiUrl).then((ok) => {
                showToast(ok ? t('common.copySuccess') : t('common.copyFailed'), ok ? 'success' : 'error');
              });
            }}
          >
            <Copy size={12} />
          </button>
        </div>
      ) : null}

      <CopyTokenPickerDialog
        isOpen={pickerMode !== null}
        onClose={() => setPickerMode(null)}
        modeLabel={pickerLabel}
        targetLabel={endpointUrl}
        tokens={tokens}
        initialTokenId={initialPickerId}
        previewText={(token) => buildSnippet(pickerMode || 'bearer-json', token)}
        resolveToken={resolveToken}
        onConfirm={async (_tokenId, token, remember) => {
          if (remember && pickerMode) {
            localStorage.setItem(rememberKey, _tokenId);
          } else {
            localStorage.removeItem(rememberKey);
          }
          const ok = await copyText(buildSnippet(pickerMode || 'bearer-json', token));
          if (!ok) {
            showToast(t('common.copyFailed'), 'error');
            return;
          }
          showToast(t('common.copySuccess'), 'success');
        }}
      />

      <ServerTokenConfigDialog
        isOpen={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        serverName={label}
        endpointUrl={endpointUrl}
        tokens={tokens}
        resolveToken={resolveToken}
        onCreateNewToken={async () => {
          const created = await createTokenKey();
          return { id: created.id, token: created.token };
        }}
      />
    </div>
  );
};
