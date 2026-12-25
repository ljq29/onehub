import { useState } from 'react';
import type { ServerConfig } from '../types';
import { apiPost } from '../utils/fetchInterceptor';
import { generateServerNameFromDisplayName, isValidServerName } from '../utils/serverName';
import { parseSmartPasteInput, type SmartPasteItem } from '../utils/smartPaste';

interface QuickPasteModalProps {
  onSuccess: () => void;
  onCancel: () => void;
  existingNames?: string[];
}

interface BatchServerResult {
  name: string;
  success: boolean;
  message?: string;
}

interface BatchImportResponse {
  success: boolean;
  message?: string;
  data?: {
    successCount: number;
    failureCount: number;
    results?: BatchServerResult[];
  };
}

const examplePlaceholder = `支持以下格式（可带 // 或 /* */ 注释、尾逗号，不完整 JSON 会自动修复）：

1. mcp.json / mcpServers 配置
{
  // 中文键名也可以
  "网页搜索": {
    "command": "npx",
    "args": ["-y", "some-mcp"],
    "env": { "API_KEY": "xxx" }
  }
}

2. 单个 server 配置对象
{ "command": "uvx", "args": ["mcp-server-fetch"], "displayName": "网页抓取" }

3. 纯命令行
npx -y @playwright/mcp@latest --headless`;

const QuickPasteModal = ({ onSuccess, onCancel, existingNames = [] }: QuickPasteModalProps) => {
  const [input, setInput] = useState('');
  const [items, setItems] = useState<SmartPasteItem[] | null>(null);
  const [manualNames, setManualNames] = useState<Set<number>>(new Set());
  const [repairedJson, setRepairedJson] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [isImporting, setIsImporting] = useState(false);

  const handlePreview = () => {
    setError('');
    try {
      const result = parseSmartPasteInput(input, existingNames);
      setItems(result.items);
      setRepairedJson(result.repairedJson);
      setWarnings(result.warnings);
      setManualNames(new Set());
    } catch (err) {
      setError((err as Error).message || '解析失败');
    }
  };

  const updateDisplayName = (index: number, value: string) => {
    if (!items) return;
    setItems((prev) => {
      if (!prev) return prev;
      const others = prev.filter((_, i) => i !== index).map((item) => item.name);
      const target = prev[index];
      const nextName = manualNames.has(index)
        ? target.name
        : generateServerNameFromDisplayName(value || target.name, [...existingNames, ...others]);
      return prev.map((item, i) =>
        i === index ? { ...item, displayName: value, name: nextName } : item,
      );
    });
  };

  const updateName = (index: number, value: string) => {
    setManualNames((prev) => new Set(prev).add(index));
    setItems((prev) =>
      prev ? prev.map((item, i) => (i === index ? { ...item, name: value } : item)) : prev,
    );
  };

  const handleImport = async () => {
    if (!items || items.length === 0 || isImporting) return;
    setIsImporting(true);
    setError('');

    try {
      const used = new Set(existingNames.map((n) => n.toLowerCase()));
      const servers = items.map((item) => {
        let name = item.name.trim();
        if (!isValidServerName(name)) {
          name = generateServerNameFromDisplayName(
            item.displayName.trim() || item.name,
            used,
          );
          used.add(name.toLowerCase());
        }
        const config: Partial<ServerConfig> = {
          ...item.config,
          ...(item.displayName.trim() ? { displayName: item.displayName.trim() } : {}),
        };
        return { name, config };
      });

      const result = (await apiPost('/servers/batch', { servers })) as BatchImportResponse;
      const data = result.data;
      const failures = (data?.results || []).filter((r) => !r.success);

      if (!result.success || !data || (data.successCount || 0) === 0) {
        setError(result.message || '导入失败，未创建任何服务器');
        return;
      }

      if ((data.failureCount || 0) > 0) {
        const detail = failures
          .map((f) => `${f.name}: ${f.message || '导入失败'}`)
          .join('\n');
        setError(`部分服务器导入失败：\n${detail}`);
        onSuccess();
        return;
      }

      onSuccess();
      onCancel();
    } catch (err) {
      setError((err as Error).message || '导入请求失败');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isImporting) onCancel();
      }}
    >
      <div className="bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow rounded-lg p-6 w-full max-w-4xl max-h-[90vh] overflow-y-auto border border-gray-200 dark:border-gray-700">
        <div className="flex justify-between items-center mb-4">
          <div>
            <h2 className="text-xl font-semibold">智能粘贴 / 快速添加</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              自动识别命令、参数、环境变量和请求头；支持中文显示名、JSONC 注释和不完整 JSON 修复
            </p>
          </div>
          <button onClick={onCancel} className="text-gray-500 hover:text-gray-700" aria-label="关闭">
            ✕
          </button>
        </div>

        {error && (
          <div className="mb-4 bg-red-50 dark:bg-red-950/40 border-l-4 border-red-500 p-4 rounded">
            <p className="text-red-700 dark:text-red-300 whitespace-pre-wrap text-sm">{error}</p>
          </div>
        )}

        {!items ? (
          <div>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="w-full h-80 px-3 py-2 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-sm"
              placeholder={examplePlaceholder}
            />
            <div className="mt-4 flex justify-end gap-3">
              <button onClick={onCancel} className="hub-btn">
                取消
              </button>
              <button onClick={handlePreview} disabled={!input.trim()} className="hub-btn primary">
                解析预览
              </button>
            </div>
          </div>
        ) : (
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium text-sm">预览（共 {items.length} 个服务器）</h3>
              {repairedJson && (
                <span className="text-xs px-2 py-1 rounded bg-amber-50 text-amber-700 border border-amber-200">
                  输入的 JSON 不完整或含非标准格式，已自动修复
                </span>
              )}
            </div>

            {warnings.length > 0 && (
              <div className="mb-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 whitespace-pre-wrap">
                {warnings.join('\n')}
              </div>
            )}

            <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
              {items.map((item, index) => (
                <div
                  key={index}
                  className="border border-gray-200 dark:border-gray-700 rounded-lg p-4 bg-gray-50 dark:bg-gray-800"
                >
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">显示名称（可中文）</label>
                      <input
                        type="text"
                        value={item.displayName}
                        onChange={(e) => updateDisplayName(index, e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-900 text-sm"
                        placeholder="例如：网页搜索"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-medium mb-1">内部标识（ASCII）</label>
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => updateName(index, e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-900 font-mono text-xs"
                        placeholder="留空则按显示名称生成"
                      />
                    </div>
                  </div>
                  <div className="space-y-1 text-xs text-gray-600 dark:text-gray-300">
                    <div>
                      <strong>类型：</strong>
                      <span className="ml-1 font-mono">{item.type}</span>
                    </div>
                    {item.config.command && (
                      <div>
                        <strong>命令：</strong>{' '}
                        <span className="font-mono break-all">
                          {item.config.command} {(item.config.args || []).join(' ')}
                        </span>
                      </div>
                    )}
                    {item.config.url && (
                      <div className="break-all">
                        <strong>URL：</strong> <span className="font-mono">{item.config.url}</span>
                      </div>
                    )}
                    {item.config.env && Object.keys(item.config.env).length > 0 && (
                      <div>
                        <strong>环境变量：</strong>
                        {Object.keys(item.config.env).join(', ')}
                      </div>
                    )}
                    {item.config.headers && Object.keys(item.config.headers).length > 0 && (
                      <div>
                        <strong>请求头：</strong>
                        {Object.keys(item.config.headers).join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex justify-end gap-3">
              <button
                onClick={() => {
                  setItems(null);
                  setError('');
                }}
                disabled={isImporting}
                className="hub-btn"
              >
                返回编辑
              </button>
              <button
                onClick={handleImport}
                disabled={isImporting}
                className="hub-btn primary"
              >
                {isImporting ? '导入中...' : `导入 ${items.length} 个服务器`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default QuickPasteModal;
