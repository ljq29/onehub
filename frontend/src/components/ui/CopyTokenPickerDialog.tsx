import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CopyTokenOption } from '@/types/copyToken';

interface CopyTokenPickerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  modeLabel: string;
  targetLabel: string;
  tokens: CopyTokenOption[];
  initialTokenId?: string;
  previewText: (token: string) => string;
  resolveToken: (tokenId: string) => Promise<string>;
  onConfirm: (tokenId: string, token: string, remember: boolean) => Promise<void> | void;
}

export const CopyTokenPickerDialog: React.FC<CopyTokenPickerDialogProps> = ({
  isOpen,
  onClose,
  modeLabel,
  targetLabel,
  tokens,
  initialTokenId,
  previewText,
  resolveToken,
  onConfirm,
}) => {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState(initialTokenId || '');
  const [remember, setRemember] = useState(true);
  const [maskPreview, setMaskPreview] = useState(false);
  const [previewToken, setPreviewToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setSelectedId(initialTokenId || tokens[0]?.id || '');
      setError('');
    }
  }, [isOpen, initialTokenId, tokens]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, busy, onClose]);

  useEffect(() => {
    let cancelled = false;
    if (!isOpen || !selectedId) {
      setPreviewToken('');
      return;
    }
    void resolveToken(selectedId)
      .then((tok) => {
        if (!cancelled) setPreviewToken(tok);
      })
      .catch(() => {
        if (!cancelled) setPreviewToken('');
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedId, resolveToken]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    if (!selectedId || busy) return;
    setBusy(true);
    setError('');
    try {
      const token = await resolveToken(selectedId);
      if (!token) throw new Error(t('copyToken.noPlaintext', { defaultValue: '无法取得该 key 的明文' }));
      await onConfirm(selectedId, token, remember);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error', { defaultValue: '操作失败' }));
    } finally {
      setBusy(false);
    }
  };

  const maskStr = (value: string) =>
    maskPreview && value ? value.replace(/(onehub_[A-Za-z0-9_]+)/g, (m) => `${m.slice(0, 10)}••••••••`) : value;

  return (
    <div
      className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="hub-card w-full max-w-2xl max-h-full overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label={t('copyToken.pickerTitle', { defaultValue: '选择用于复制的 token' })}
      >
        <div
          className="flex items-start justify-between gap-3 px-4 py-3"
          style={{ borderBottom: '1px solid var(--hub-line-2)' }}
        >
          <div className="min-w-0">
            <div className="text-[14px] font-medium" style={{ color: 'var(--hub-ink)' }}>
              {t('copyToken.pickerTitle', { defaultValue: '选择用于复制的 token' })}
            </div>
            <div className="text-[12px] mt-0.5 break-all" style={{ color: 'var(--hub-ink-3)' }}>
              {targetLabel} · {modeLabel}
            </div>
          </div>
          <button
            className="hub-icon-btn sm"
            onClick={onClose}
            aria-label={t('app.closeButton', { defaultValue: '关闭' })}
          >
            ✕
          </button>
        </div>

        <div className="px-4 py-3 space-y-3 max-h-[60vh] overflow-auto">
          <div className="space-y-2">
            {tokens.map((item) => {
              const selected = item.id === selectedId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className="w-full text-left px-3 py-2.5 rounded-md transition-colors hover:bg-[var(--hub-surface-hover)]"
                  style={{
                    border: `1px solid ${selected ? 'var(--hub-ink)' : 'var(--hub-line)'}`,
                    background: selected ? 'var(--hub-bg-2)' : 'var(--hub-surface)',
                  }}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-medium" style={{ color: 'var(--hub-ink)' }}>
                      {item.name}
                    </span>
                    <span className="hub-tag">kind: '{item.kind}'</span>
                    <span className="ms-auto text-[11.5px]" style={{ color: 'var(--hub-ok)' }}>
                      {t('copyToken.available', { defaultValue: '可用' })}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap mt-1 text-[12px]" style={{ color: 'var(--hub-ink-2)' }}>
                    <span>{item.scopeLabel}</span>
                    <span style={{ color: 'var(--hub-ink-3)' }}>{item.expiryLabel}</span>
                  </div>
                  <div className="hub-mono mt-1 text-[11px]" style={{ color: 'var(--hub-ink-3)' }}>
                    {item.maskedPrefix}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--hub-ink-2)' }}>
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              {t('copyToken.rememberChoice', { defaultValue: '在本浏览器记住本次选择' })}
            </label>
          </div>

          {error && (
            <p className="text-[12px] m-0" style={{ color: 'var(--hub-err)' }}>
              {error}
            </p>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[12px]" style={{ color: 'var(--hub-ink-2)' }}>
                {t('copyToken.previewLabel', { defaultValue: '复制预览' })}
              </span>
              <label className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--hub-ink-3)' }}>
                <input type="checkbox" checked={maskPreview} onChange={(e) => setMaskPreview(e.target.checked)} />
                {t('copyToken.maskToken', { defaultValue: '遮蔽 token' })}
              </label>
            </div>
            <pre
              className="hub-mono m-0 p-3 rounded-md overflow-auto"
              style={{
                background: 'var(--hub-bg-2)',
                border: '1px solid var(--hub-line-2)',
                fontSize: 12,
                lineHeight: 1.5,
                color: 'var(--hub-ink-2)',
                maxHeight: 200,
              }}
            >
              <code>{previewToken ? maskStr(previewText(previewToken)) : '—'}</code>
            </pre>
          </div>
        </div>

        <div
          className="flex items-center justify-between gap-2 px-4 py-3"
          style={{ borderTop: '1px solid var(--hub-line-2)' }}
        >
          <span className="text-[12px]" style={{ color: 'var(--hub-ink-3)' }}>
            {tokens.find((item) => item.id === selectedId)?.name || ''}
          </span>
          <div className="flex gap-2">
            <button type="button" className="hub-btn" onClick={onClose}>
              {t('common.cancel', { defaultValue: '取消' })}
            </button>
            <button type="button" className="hub-btn primary" disabled={!selectedId || busy} onClick={() => void handleConfirm()}>
              {t('common.copy', { defaultValue: '复制' })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CopyTokenPickerDialog;
