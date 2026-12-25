import { Switch } from '@/components/ui/ToggleGroup';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  Plus,
  Radio,
  Share2,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { EnvVar } from '@/types';
import type { ServerType } from '../../utils/serverFormUi';
import {
  getPresetGroups,
  pickLocalized,
  type FormPresetItem,
  type PresetKind,
} from './serverFormPresets';

let presetPanelSeq = 0;

export const FORM_CONTROL_CLASS =
  'w-full h-9 px-3 text-[13px] form-input transition-colors';

export const FORM_TEXTAREA_CLASS =
  'w-full py-2 px-3 text-[13px] form-input transition-colors';

interface SectionCardProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}

export const SectionCard: React.FC<SectionCardProps> = ({
  title,
  description,
  action,
  children,
}) => (
  <section
    className="rounded-[10px] p-4 space-y-4"
    style={{
      border: '1px solid var(--hub-line)',
      background: 'var(--hub-surface)',
    }}
  >
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-[13px] font-semibold text-[var(--hub-ink)]">{title}</h3>
        {description && (
          <p className="text-xs text-[var(--hub-ink-3)] mt-0.5 leading-relaxed">{description}</p>
        )}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
    {children}
  </section>
);

interface FieldLabelProps {
  htmlFor?: string;
  required?: boolean;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const FieldLabel: React.FC<FieldLabelProps> = ({
  htmlFor,
  required,
  children,
  action,
  className = 'mb-1.5',
}) => (
  <div className={`flex items-center justify-between gap-2 ${className}`}>
    <label
      htmlFor={htmlFor}
      className="block text-[12.5px] font-medium text-[var(--hub-ink-2)]"
    >
      {children}
      {required && (
        <span className="ml-0.5 text-[var(--hub-err)]" aria-hidden="true">
          *
        </span>
      )}
    </label>
    {action}
  </div>
);

interface PasswordInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  inputClassName?: string;
}

export const PasswordInput: React.FC<PasswordInputProps> = ({
  inputClassName = FORM_CONTROL_CLASS,
  className = '',
  ...props
}) => {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  return (
    <div className={`relative ${className}`}>
      <input
        autoComplete="new-password"
        {...props}
        type={visible ? 'text' : 'password'}
        className={`${inputClassName} pr-9`}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        disabled={props.disabled}
        aria-label={visible ? t('server.hideSecret', 'Hide secret') : t('server.showSecret', 'Show secret')}
        className="hub-icon-btn sm absolute right-1 top-1/2 -translate-y-1/2"
      >
        {visible ? <EyeOff size={14} /> : <Eye size={14} />}
      </button>
    </div>
  );
};

interface PresetPanelProps {
  kind: PresetKind;
  language: string | undefined;
  onPick: (item: FormPresetItem) => void;
  panelRef?: React.Ref<HTMLDivElement>;
}

const PresetPanel: React.FC<PresetPanelProps> = ({ kind, language, onPick, panelRef }) => {
  const [query, setQuery] = useState('');
  const isZh = Boolean(language?.toLowerCase().startsWith('zh'));
  const normalized = query.trim().toLowerCase();
  const groups = getPresetGroups(kind)
    .map((group) => ({
      group: group.group,
      items: group.items.filter((item) => {
        if (!normalized) return true;
        const label = kind === 'arg' ? item.value : item.key || '';
        return `${label} ${item.desc.zh} ${item.desc.en}`.toLowerCase().includes(normalized);
      }),
    }))
    .filter((entry) => entry.items.length > 0);

  return (
    <div
      ref={panelRef}
      className="hub-preset-panel"
      role="region"
      aria-label={isZh ? '常用项' : 'Common presets'}
    >
      <input
        type="search"
        className="hub-preset-search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          isZh ? '搜索常用项（名称或说明）…' : 'Search presets (name or description)…'
        }
        aria-label={isZh ? '搜索常用项' : 'Search presets'}
      />
      <div className="hub-preset-list">
        {groups.map(({ group, items }) => (
          <div className="hub-preset-group" key={group.en}>
            <div className="hub-preset-group-title">{pickLocalized(group, language)}</div>
            {items.map((item) => {
              const label = kind === 'arg' ? item.value : item.key || '';
              const badge = pickLocalized(item.badge, language);
              return (
                <button
                  key={label}
                  type="button"
                  className="hub-preset-item"
                  onClick={() => onPick(item)}
                >
                  <div className="hub-preset-item-top">
                    <span className="hub-preset-item-key hub-mono">{label}</span>
                    {badge && (
                      <span className={`hub-preset-badge${item.warn ? ' warn' : ''}`}>{badge}</span>
                    )}
                  </div>
                  <div className="hub-preset-item-desc">
                    {pickLocalized(item.desc, language)}
                  </div>
                </button>
              );
            })}
          </div>
        ))}
        {groups.length === 0 && (
          <div className="hub-preset-empty">
            {isZh ? '没有匹配的常用项' : 'No matching presets'}
          </div>
        )}
      </div>
    </div>
  );
};

interface KeyValueListEditorProps {
  label: string;
  addLabel: string;
  items: EnvVar[];
  onAdd: () => void;
  onChange: (index: number, field: 'key' | 'value' | 'visible', value: string | boolean) => void;
  onRemove: (index: number) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  visibilityLabel: string;
  savedValuePlaceholder: string;
  visibleAfterSavePlaceholder: string;
  getRemoveAriaLabel: (index: number) => string;
  separator?: string;
  presetKind?: PresetKind;
}

export const KeyValueListEditor: React.FC<KeyValueListEditorProps> = ({
  label,
  addLabel,
  items,
  onAdd,
  onChange,
  onRemove,
  keyPlaceholder,
  valuePlaceholder,
  visibilityLabel,
  savedValuePlaceholder,
  visibleAfterSavePlaceholder,
  getRemoveAriaLabel,
  separator = ':',
  presetKind,
}) => {
  const { i18n } = useTranslation();
  const isZh = Boolean(i18n.language?.toLowerCase().startsWith('zh'));
  const [presetOpen, setPresetOpen] = useState(false);
  const [flashIndex, setFlashIndex] = useState<number | null>(null);
  const [presetHint, setPresetHint] = useState('');
  const valueInputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const presetPanelRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusRef = useRef<number | null>(null);
  const panelIdRef = useRef(++presetPanelSeq);
  const flashTimerRef = useRef<number | undefined>(undefined);
  const hintTimerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(flashTimerRef.current);
      window.clearTimeout(hintTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === null || pending >= items.length) return;
    pendingFocusRef.current = null;
    const input = valueInputsRef.current[pending];
    if (input) {
      input.focus();
      try {
        input.setSelectionRange(input.value.length, input.value.length);
      } catch {
        /* selection range is not supported on every input type */
      }
    }
  }, [items.length]);

  useEffect(() => {
    if (!presetOpen) return;
    const onOtherOpen = (event: Event) => {
      if ((event as CustomEvent<number>).detail !== panelIdRef.current) setPresetOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPresetOpen(false);
    };
    window.addEventListener('hub-preset-panel-open', onOtherOpen);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('hub-preset-panel-open', onOtherOpen);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [presetOpen]);

  useEffect(() => {
    if (!presetOpen) return;
    const frame = window.requestAnimationFrame(() => {
      presetPanelRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [presetOpen]);

  const togglePresetPanel = () => {
    const next = !presetOpen;
    setPresetOpen(next);
    if (next) {
      window.dispatchEvent(
        new CustomEvent('hub-preset-panel-open', { detail: panelIdRef.current }),
      );
    }
  };

  const handlePresetPick = (preset: FormPresetItem) => {
    const presetKey = (preset.key || '').trim();
    const existingIndex = items.findIndex(
      (item) => item.key.trim().toLowerCase() === presetKey.toLowerCase(),
    );
    if (existingIndex >= 0) {
      setFlashIndex(existingIndex);
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setFlashIndex(null), 1200);
      setPresetHint(
        isZh
          ? `「${presetKey}」已存在，已定位到该行`
          : `"${presetKey}" already exists; moved to that row`,
      );
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = window.setTimeout(() => setPresetHint(''), 2400);
      const input = valueInputsRef.current[existingIndex];
      if (input) {
        input.scrollIntoView({ block: 'nearest' });
        input.focus();
      }
      setPresetOpen(false);
      return;
    }
    const index = items.length;
    pendingFocusRef.current = index;
    onAdd();
    onChange(index, 'key', presetKey);
    onChange(index, 'value', preset.value);
    onChange(index, 'visible', preset.visible === true);
    setPresetOpen(false);
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-[12.5px] font-medium text-[var(--hub-ink-2)]">{label}</span>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={onAdd} className="hub-btn sm">
            <Plus size={13} />
            {addLabel}
          </button>
          {presetKind && (
            <button
              type="button"
              onClick={togglePresetPanel}
              className="hub-btn sm"
              aria-expanded={presetOpen}
              aria-haspopup="true"
            >
              {isZh ? '常用' : 'Common'}
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {presetOpen && presetKind && (
        <PresetPanel
          kind={presetKind}
          language={i18n.language}
          onPick={handlePresetPick}
          panelRef={presetPanelRef}
        />
      )}
      {presetHint && (
        <p role="status" className="text-xs mb-1.5" style={{ color: 'var(--hub-warn)' }}>
          {presetHint}
        </p>
      )}
      {items.length > 0 && (
        <div className="space-y-2">
          {items.map((item, index) => (
            <div
              key={index}
              className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_auto]${
                flashIndex === index ? ' hub-preset-row-flash' : ''
              }`}
            >
              <input
                type="text"
                value={item.key}
                readOnly={item.retain && item.hidden}
                onChange={(e) => onChange(index, 'key', e.target.value)}
                className={`${FORM_CONTROL_CLASS} flex-1 min-w-0 hub-mono`}
                placeholder={keyPlaceholder}
              />
              <span className="text-xs text-[var(--hub-ink-3)] select-none">{separator}</span>
              <input
                type={item.visible ? 'text' : 'password'}
                autoComplete="new-password"
                ref={(el) => {
                  valueInputsRef.current[index] = el;
                }}
                value={item.value}
                onChange={(e) => onChange(index, 'value', e.target.value)}
                className={`${FORM_CONTROL_CLASS} flex-1 min-w-0`}
                placeholder={
                  item.retain && item.hidden
                    ? item.visible
                      ? visibleAfterSavePlaceholder
                      : savedValuePlaceholder
                    : valuePlaceholder
                }
              />
              <label className="col-span-2 row-start-2 inline-flex items-center gap-1.5 text-xs sm:col-span-1 sm:col-start-4 sm:row-start-1">
                <Switch
                  checked={item.visible === true}
                  onCheckedChange={(checked) => onChange(index, 'visible', checked)}
                  size="compact"
                  aria-label={`${visibilityLabel} ${item.key || index + 1}`}
                />
                {visibilityLabel}
                <span aria-live="polite" className="sr-only">
                  {item.retain && item.hidden && item.visible ? visibleAfterSavePlaceholder : ''}
                </span>
              </label>
              <button
                type="button"
                onClick={() => onRemove(index)}
                aria-label={getRemoveAriaLabel(index + 1)}
                className="hub-icon-btn sm danger col-start-3 row-start-2 justify-self-end sm:col-start-5 sm:row-start-1"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface ArgumentListEditorProps {
  label: string;
  hint: string;
  addLabel: string;
  args: string[];
  onAdd: () => void;
  onChange: (index: number, value: string) => void;
  onRemove: (index: number) => void;
  getItemAriaLabel: (index: number) => string;
  getRemoveAriaLabel: (index: number) => string;
  presetKind?: PresetKind;
}

export const ArgumentListEditor: React.FC<ArgumentListEditorProps> = ({
  label,
  hint,
  addLabel,
  args,
  onAdd,
  onChange,
  onRemove,
  getItemAriaLabel,
  getRemoveAriaLabel,
  presetKind,
}) => {
  const { i18n } = useTranslation();
  const isZh = Boolean(i18n.language?.toLowerCase().startsWith('zh'));
  const [presetOpen, setPresetOpen] = useState(false);
  const [flashIndex, setFlashIndex] = useState<number | null>(null);
  const [presetHint, setPresetHint] = useState('');
  const argInputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const presetPanelRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusRef = useRef<number | null>(null);
  const panelIdRef = useRef(++presetPanelSeq);
  const flashTimerRef = useRef<number | undefined>(undefined);
  const hintTimerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(flashTimerRef.current);
      window.clearTimeout(hintTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === null || pending >= args.length) return;
    pendingFocusRef.current = null;
    const input = argInputsRef.current[pending];
    if (input) input.focus();
  }, [args.length]);

  useEffect(() => {
    if (!presetOpen) return;
    const onOtherOpen = (event: Event) => {
      if ((event as CustomEvent<number>).detail !== panelIdRef.current) setPresetOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPresetOpen(false);
    };
    window.addEventListener('hub-preset-panel-open', onOtherOpen);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('hub-preset-panel-open', onOtherOpen);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [presetOpen]);

  useEffect(() => {
    if (!presetOpen) return;
    const frame = window.requestAnimationFrame(() => {
      presetPanelRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [presetOpen]);

  const togglePresetPanel = () => {
    const next = !presetOpen;
    setPresetOpen(next);
    if (next) {
      window.dispatchEvent(
        new CustomEvent('hub-preset-panel-open', { detail: panelIdRef.current }),
      );
    }
  };

  const handlePresetPick = (preset: FormPresetItem) => {
    const existingIndex = args.findIndex((arg) => arg === preset.value);
    if (existingIndex >= 0) {
      setFlashIndex(existingIndex);
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setFlashIndex(null), 1200);
      setPresetHint(
        isZh
          ? `参数「${preset.value}」已存在，已定位到该行`
          : `Argument "${preset.value}" already exists; moved to that row`,
      );
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = window.setTimeout(() => setPresetHint(''), 2400);
      const input = argInputsRef.current[existingIndex];
      if (input) {
        input.scrollIntoView({ block: 'nearest' });
        input.focus();
      }
      setPresetOpen(false);
      return;
    }
    const index = args.length;
    pendingFocusRef.current = index;
    onAdd();
    onChange(index, preset.value);
    setPresetOpen(false);
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[12.5px] font-medium text-[var(--hub-ink-2)]">{label}</span>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={onAdd} className="hub-btn sm">
            <Plus size={13} />
            {addLabel}
          </button>
          {presetKind && (
            <button
              type="button"
              onClick={togglePresetPanel}
              className="hub-btn sm"
              aria-expanded={presetOpen}
              aria-haspopup="true"
            >
              {isZh ? '常用' : 'Common'}
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <p className="text-xs text-[var(--hub-ink-3)] mb-2">{hint}</p>
      {presetOpen && presetKind && (
        <PresetPanel
          kind={presetKind}
          language={i18n.language}
          onPick={handlePresetPick}
          panelRef={presetPanelRef}
        />
      )}
      {presetHint && (
        <p role="status" className="text-xs mb-1.5" style={{ color: 'var(--hub-warn)' }}>
          {presetHint}
        </p>
      )}
      {args.length > 0 && (
        <div className="space-y-2">
          {args.map((arg, index) => (
            <div
              key={index}
              className={`flex items-center gap-2${flashIndex === index ? ' hub-preset-row-flash' : ''}`}
            >
              <input
                type="text"
                aria-label={getItemAriaLabel(index + 1)}
                ref={(el) => {
                  argInputsRef.current[index] = el;
                }}
                value={arg}
                onChange={(e) => onChange(index, e.target.value)}
                className={`${FORM_CONTROL_CLASS} flex-1 min-w-0 hub-mono`}
              />
              <button
                type="button"
                aria-label={getRemoveAriaLabel(index + 1)}
                onClick={() => onRemove(index)}
                className="hub-icon-btn sm danger flex-shrink-0"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface ServerTypeSelectorProps {
  value: ServerType;
  onChange: (type: ServerType) => void;
  canInstallStdio: boolean;
}

const SERVER_TYPE_OPTIONS: Array<{
  type: ServerType;
  id: string;
  labelKey: string;
  hintKey: string;
  fallbackHint: string;
  icon: typeof Terminal;
}> = [
  {
    type: 'stdio',
    id: 'server-type-stdio',
    labelKey: 'server.typeStdio',
    hintKey: 'server.typeStdioHint',
    fallbackHint: 'Local command',
    icon: Terminal,
  },
  {
    type: 'streamable-http',
    id: 'server-type-streamable-http',
    labelKey: 'server.typeStreamableHttp',
    hintKey: 'server.typeStreamableHttpHint',
    fallbackHint: 'Recommended remote',
    icon: Globe,
  },
  {
    type: 'sse',
    id: 'server-type-sse',
    labelKey: 'server.typeSse',
    hintKey: 'server.typeSseHint',
    fallbackHint: 'Legacy SSE stream',
    icon: Radio,
  },
  {
    type: 'openapi',
    id: 'server-type-openapi',
    labelKey: 'server.typeOpenapi',
    hintKey: 'server.typeOpenapiHint',
    fallbackHint: 'REST API bridge',
    icon: FileCode2,
  },
  {
    type: 'graphql',
    id: 'server-type-graphql',
    labelKey: 'server.typeGraphql',
    hintKey: 'server.typeGraphqlHint',
    fallbackHint: 'Predefined queries',
    icon: Share2,
  },
];

export const ServerTypeSelector: React.FC<ServerTypeSelectorProps> = ({
  value,
  onChange,
  canInstallStdio,
}) => {
  const { t } = useTranslation();

  return (
    <div role="radiogroup" aria-label={t('server.type')} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      {SERVER_TYPE_OPTIONS.map(({ type, id, labelKey, hintKey, fallbackHint, icon: Icon }) => {
        const selected = value === type;
        const disabled = type === 'stdio' && !canInstallStdio;

        return (
          <label
            key={type}
            htmlFor={id}
            className={`hub-server-type-option ${selected ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`}
          >
            <input
              type="radio"
              id={id}
              name="serverType"
              value={type}
              checked={selected}
              disabled={disabled}
              aria-describedby={disabled ? 'local-execution-permission' : undefined}
              onChange={() => onChange(type)}
              className="sr-only"
            />
            <div className="flex items-center gap-1.5 min-w-0">
              <Icon size={14} className="flex-shrink-0" />
              <span className="text-[12.5px] font-medium truncate">{t(labelKey)}</span>
            </div>
            <span className="text-[11px] text-[var(--hub-ink-3)] truncate">
              {t(hintKey, fallbackHint)}
            </span>
          </label>
        );
      })}
    </div>
  );
};
