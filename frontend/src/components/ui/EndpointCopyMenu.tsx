import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, FileCode, KeyRound, Link2, Settings2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts/ToastContext';
import { cn } from '@/utils/cn';

interface EndpointCopyMenuProps {
  url: string;
  label?: string;
  prefix?: string;
  busy?: boolean;
  onCopyUrl: () => Promise<void> | void;
  onCopyKeyUrl: () => Promise<void> | void;
  onCopyBearerConfig: () => Promise<void> | void;
  onOpenTemplates: () => void;
}

const menuItemClass =
  'flex items-center gap-2 w-full px-2.5 py-1.5 text-[13px] rounded-md hover:bg-[var(--hub-surface-hover)] text-left disabled:opacity-50';

export const EndpointCopyMenu: React.FC<EndpointCopyMenuProps> = ({
  url,
  label,
  prefix = '/mcp/',
  busy = false,
  onCopyUrl,
  onCopyKeyUrl,
  onCopyBearerConfig,
  onOpenTemplates,
}) => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const mainTitle = t('copyMenu.urlOnly', { defaultValue: '复制 URL' });

  const runMain = async () => {
    try {
      await onCopyUrl();
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('common.copyFailed'), 'error');
    }
  };

  return (
    <div ref={rootRef} className="relative inline-flex items-center" style={{ height: 26 }}>
      <div className={cn('hub-endpoint')} style={{ height: 26 }} role="group" aria-label={url}>
        {prefix && <div className="hub-endpoint-label">{prefix}</div>}
        <div className="hub-endpoint-url" title={url} style={{ maxWidth: 200 }}>
          {label || url}
        </div>
        <button
          type="button"
          className={cn('hub-endpoint-copy', copied ? 'copied' : '')}
          title={mainTitle}
          aria-label={mainTitle}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            void runMain();
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
        <button
          type="button"
          className="hub-endpoint-copy"
          style={{ width: 22 }}
          title={t('copyMenu.moreFormats', { defaultValue: '选择复制格式' })}
          aria-label={t('copyMenu.moreFormats', { defaultValue: '选择复制格式' })}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
        >
          <ChevronDown size={13} />
        </button>
      </div>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-30 hub-card"
          style={{ minWidth: 250, padding: 4, boxShadow: '0 8px 24px rgba(0,0,0,0.08)' }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className={menuItemClass}
            style={{ color: 'var(--hub-ink)' }}
            onClick={() => {
              setOpen(false);
              void onCopyUrl();
            }}
          >
            <Link2 size={13} style={{ color: 'var(--hub-ink-3)', flexShrink: 0 }} />
            <span className="flex-1">{t('copyMenu.urlOnly', { defaultValue: '复制 URL' })}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={menuItemClass}
            style={{ color: 'var(--hub-ink)' }}
            onClick={() => {
              setOpen(false);
              void onCopyKeyUrl();
            }}
          >
            <KeyRound size={13} style={{ color: 'var(--hub-ink-3)', flexShrink: 0 }} />
            <span className="flex-1">{t('copyMenu.keyUrl', { defaultValue: '复制 URL（带 ?key= token）' })}</span>
            <span className="ms-auto text-[11px]" style={{ color: 'var(--hub-ink-3)' }}>
              ?key=
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={menuItemClass}
            style={{ color: 'var(--hub-ink)' }}
            onClick={() => {
              setOpen(false);
              void onCopyBearerConfig();
            }}
          >
            <FileCode size={13} style={{ color: 'var(--hub-ink-3)', flexShrink: 0 }} />
            <span className="flex-1">{t('copyMenu.bearerConfig', { defaultValue: '复制通用 mcp.json（Bearer）' })}</span>
            <span className="ms-auto text-[11px]" style={{ color: 'var(--hub-ink-3)' }}>
              {t('copyMenu.recommended', { defaultValue: '推荐' })}
            </span>
          </button>

          <div style={{ borderTop: '1px solid var(--hub-line-2)', margin: '4px 6px' }} />

          <button
            type="button"
            role="menuitem"
            className={menuItemClass}
            style={{ color: 'var(--hub-ink)' }}
            onClick={() => {
              setOpen(false);
              onOpenTemplates();
            }}
          >
            <Settings2 size={13} style={{ color: 'var(--hub-ink-3)', flexShrink: 0 }} />
            <span className="flex-1">{t('copyMenu.moreTemplates', { defaultValue: '更多客户端模板…' })}</span>
          </button>
        </div>
      )}
    </div>
  );
};

export default EndpointCopyMenu;
