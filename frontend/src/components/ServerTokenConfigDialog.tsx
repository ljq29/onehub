import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts/ToastContext';
import { copyText } from '@/utils/clipboard';
import {
  ACCESS_TOKEN_PLACEHOLDER,
  CLIENT_SNIPPET_PRESETS,
  DEFAULT_CLIENT_SNIPPET_ID,
  buildClientSnippetBlocks,
  type ClientSnippetId,
  type ClientSnippetTarget,
} from '@/utils/mcpClientSnippets';
import type { CopyTokenOption } from '@/types/copyToken';
import ClientConfigAuthOptions, {
  type ClientAuthMode,
} from '@/components/ui/ClientConfigAuthOptions';

interface ServerTokenConfigDialogProps {
  isOpen: boolean;
  onClose: () => void;
  serverName: string;
  endpointUrl: string;
  tokens: CopyTokenOption[];
  resolveToken: (id: string) => Promise<string>;
  onCreateNewToken: () => Promise<{ id: string; token: string }>;
}

export const ServerTokenConfigDialog: React.FC<ServerTokenConfigDialogProps> = ({
  isOpen,
  onClose,
  serverName,
  endpointUrl,
  tokens,
  resolveToken,
  onCreateNewToken,
}) => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [activeId, setActiveId] = useState<ClientSnippetId>(DEFAULT_CLIENT_SNIPPET_ID);
  const [copiedBlock, setCopiedBlock] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<ClientAuthMode>('bearer');
  const [selectedTokenId, setSelectedTokenId] = useState('');
  const [tokenCache, setTokenCache] = useState<Record<string, string>>({});
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setCopiedBlock(null);
      setActiveId(DEFAULT_CLIENT_SNIPPET_ID);
      return;
    }
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => {
      returnFocusRef.current?.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const effectiveTokenId = tokens.some((item) => item.id === selectedTokenId)
    ? selectedTokenId
    : (tokens[0]?.id ?? '');

  useEffect(() => {
    if (!isOpen || authMode === 'none' || !effectiveTokenId || tokenCache[effectiveTokenId]) return;
    let cancelled = false;
    void resolveToken(effectiveTokenId)
      .then((tok) => {
        if (!cancelled && tok) setTokenCache((prev) => ({ ...prev, [effectiveTokenId]: tok }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, authMode, effectiveTokenId, tokenCache, resolveToken]);

  const buildTarget = useCallback((token: string): ClientSnippetTarget => {
    if (authMode === 'none' || !token) {
      return {
        name: serverName,
        url: endpointUrl,
        headers: { Authorization: `Bearer ${ACCESS_TOKEN_PLACEHOLDER}` },
      };
    }
    if (authMode === 'query') {
      return { name: serverName, url: `${endpointUrl}?key=${token}` };
    }
    return {
      name: serverName,
      url: endpointUrl,
      headers: { Authorization: `Bearer ${token}` },
    };
  }, [authMode, endpointUrl, serverName]);

  const blocks = useMemo(() => {
    const token = effectiveTokenId ? (tokenCache[effectiveTokenId] ?? '') : '';
    const target = buildTarget(token);
    return buildClientSnippetBlocks(activeId, target, {
      tokenPromptDescription: t('clientConfig.tokenPrompt'),
    });
  }, [activeId, buildTarget, tokenCache, effectiveTokenId, t]);

  if (!isOpen) return null;

  const handleCopy = async (index: number, kind: string) => {
    try {
      let finalBlocks = blocks;
      if (authMode !== 'none') {
        let token = effectiveTokenId ? await resolveToken(effectiveTokenId) : '';
        if (!token) {
          const created = await onCreateNewToken();
          token = created.token;
          setSelectedTokenId(created.id);
          setTokenCache((prev) => ({ ...prev, [created.id]: created.token }));
        }
        finalBlocks = buildClientSnippetBlocks(activeId, buildTarget(token), {
          tokenPromptDescription: t('clientConfig.tokenPrompt'),
        });
      }
      const value = finalBlocks[index]?.text ?? blocks[index]?.text ?? '';
      const ok = await copyText(value);
      if (!ok) {
        showToast(t('common.copyFailed'), 'error');
        return;
      }
      const key = `${activeId}:${index}:${authMode}:${effectiveTokenId}`;
      setCopiedBlock(key);
      showToast(`${t('common.copySuccess')} · ${kind}`, 'success');
      setTimeout(() => setCopiedBlock((current) => (current === key ? null : current)), 1500);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('common.copyFailed'), 'error');
    }
  };

  const title = t('clientConfig.title');

  return (
    <div
      className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="hub-card w-full max-w-2xl max-h-full overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div
          className="flex items-start justify-between gap-3 px-4 py-3"
          style={{ borderBottom: '1px solid var(--hub-line-2)' }}
        >
          <div className="min-w-0">
            <div className="text-[14px] font-medium" style={{ color: 'var(--hub-ink)' }}>{title}</div>
            <div className="text-[12px] mt-0.5" style={{ color: 'var(--hub-ink-3)' }}>
              {t('clientConfig.description', { name: serverName })}
            </div>
          </div>
          <button className="hub-icon-btn sm" onClick={onClose} aria-label={t('app.closeButton')}>
            <X size={13} />
          </button>
        </div>

        <div className="px-4 pt-3">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label={title}>
            {CLIENT_SNIPPET_PRESETS.map((preset) => {
              const active = preset.id === activeId;
              return (
                <button
                  key={preset.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveId(preset.id)}
                  className="px-2.5 py-1 rounded-md text-[12px] transition-colors hover:bg-[var(--hub-surface-hover)]"
                  style={{
                    background: active ? 'var(--hub-surface)' : 'transparent',
                    border: '1px solid ' + (active ? 'var(--hub-line)' : 'transparent'),
                    color: active ? 'var(--hub-ink)' : 'var(--hub-ink-2)',
                  }}
                >
                  {t(`clientConfig.clients.${preset.id}.label`)}
                </button>
              );
            })}
          </div>
          <p className="text-[12px] mt-3" style={{ color: 'var(--hub-ink-3)' }}>
            {t(`clientConfig.clients.${activeId}.hint`)}
          </p>
        </div>

        <div className="px-4 pb-4 pt-2 space-y-3 max-h-[60vh] overflow-auto">
          <div className="py-2" style={{ borderBottom: '1px solid var(--hub-line-2)' }}>
            <ClientConfigAuthOptions
              mode={authMode}
              onModeChange={setAuthMode}
              tokens={tokens}
              selectedTokenId={effectiveTokenId}
              onSelectToken={setSelectedTokenId}
              onCreateNewToken={() => {
                void onCreateNewToken()
                  .then((created) => {
                    setSelectedTokenId(created.id);
                    setTokenCache((prev) => ({ ...prev, [created.id]: created.token }));
                  })
                  .catch((error) => {
                    showToast(
                      error instanceof Error ? error.message : t('common.error'),
                      'error',
                    );
                  });
              }}
            />
          </div>

          {blocks.map((block, index) => {
            const key = `${activeId}:${index}:${authMode}:${effectiveTokenId}`;
            const copied = copiedBlock === key;
            return (
              <div key={key}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[12px]" style={{ color: 'var(--hub-ink-2)' }}>
                    {block.kind === 'command' ? 'claude mcp add' : t('clientConfig.configBlock')}
                  </span>
                  <button
                    className="hub-btn sm"
                    onClick={() => void handleCopy(index, t('clientConfig.configBlock'))}
                  >
                    {copied ? (
                      <Check size={12} className="text-[var(--hub-ok)]" />
                    ) : (
                      <Copy size={12} />
                    )}
                    {copied ? t('clientConfig.copied') : t('common.copy')}
                  </button>
                </div>
                <pre
                  className="hub-mono m-0 p-3 rounded-md overflow-auto"
                  style={{
                    background: 'var(--hub-bg-2)',
                    border: '1px solid var(--hub-line-2)',
                    fontSize: 12,
                    lineHeight: 1.5,
                    color: 'var(--hub-ink-2)',
                    maxHeight: 320,
                  }}
                >
                  <code>{block.text}</code>
                </pre>
              </div>
            );
          })}
        </div>

        <div
          className="flex justify-end px-4 py-3"
          style={{ borderTop: '1px solid var(--hub-line-2)' }}
        >
          <button className="hub-btn" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ServerTokenConfigDialog;
