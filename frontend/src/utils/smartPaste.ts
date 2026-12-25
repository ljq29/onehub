import { jsonrepair } from 'jsonrepair';
import type { ServerConfig } from '../types';
import { generateServerNameFromDisplayName, isValidServerName } from './serverName';

export type SmartPasteServerType = 'stdio' | 'sse' | 'streamable-http';

export interface SmartPasteItem {
  name: string;
  displayName: string;
  type: SmartPasteServerType;
  config: Partial<ServerConfig>;
  repairedJson?: boolean;
}

export interface SmartPasteResult {
  items: SmartPasteItem[];
  repairedJson: boolean;
  warnings: string[];
}

type RawRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stringRecord = (value: unknown): Record<string, string> | undefined => {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k.trim() && v !== undefined && v !== null) out[k.trim()] = String(v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

const stripJsonComments = (text: string): string => {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i++;
      }
      i++;
      continue;
    }
    out += ch;
  }
  return out;
};

const tryRepair = (text: string): string | null => {
  try {
    return jsonrepair(text);
  } catch {
    return null;
  }
};

export const parseLooseJson = (input: string): { value: unknown; repaired: boolean } => {
  const trimmed = input.replace(/^\uFEFF/, '').trim();
  try {
    return { value: JSON.parse(trimmed), repaired: false };
  } catch {
    // Try JSONC comments and incomplete-JSON repair below.
  }

  const withoutComments = stripJsonComments(trimmed);
  const repairedCandidates = [tryRepair(trimmed), tryRepair(withoutComments)];
  for (const candidate of repairedCandidates) {
    if (!candidate) continue;
    try {
      return { value: JSON.parse(candidate), repaired: true };
    } catch {
      // Try next candidate.
    }
  }
  throw new Error('JSON 解析失败：已尝试处理注释、尾逗号和不完整结构，但仍无法识别');
};

export interface ParsedCommandLine {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export const parseShellCommand = (raw: string): ParsedCommandLine => {
  const input = raw.trim().replace(/^\uFEFF/, '');
  const tokens: string[] = [];
  let current = '';
  let started = false;
  let single = false;
  let double = false;
  let escaped = false;

  for (const ch of input) {
    if (escaped) {
      current += ch;
      escaped = false;
      started = true;
      continue;
    }
    if (ch === '\\' && !single) {
      escaped = true;
      started = true;
      continue;
    }
    if (ch === "'" && !double) {
      single = !single;
      started = true;
      continue;
    }
    if (ch === '"' && !single) {
      double = !double;
      started = true;
      continue;
    }
    if (/\s/.test(ch) && !single && !double) {
      if (started) {
        tokens.push(current);
        current = '';
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }
  if (escaped) current += '\\';
  if (started) tokens.push(current);

  let list = [...tokens];
  if ((list[0] === 'cmd' || list[0] === 'cmd.exe') && list[1] === '/c') {
    list = list.slice(2);
    if (list.length === 1 && /\s/.test(list[0])) return parseShellCommand(list[0]);
  } else if ((list[0] === 'sh' || list[0] === 'bash') && list[1] === '-c' && list.length === 3) {
    return parseShellCommand(list[2]);
  }
  if (list[0] === 'env') {
    list = list.slice(1);
  }

  const env: Record<string, string> = {};
  while (list.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(list[0])) {
    const token = list.shift() as string;
    const eq = token.indexOf('=');
    env[token.slice(0, eq)] = token.slice(eq + 1);
  }

  const command = (list.shift() || '').trim();
  if (!command) {
    throw new Error('未识别到可执行命令');
  }
  return { command, args: list, env: Object.keys(env).length > 0 ? env : undefined };
};

const packageNameToSlug = (pkg: string): string => {
  let name = pkg.trim();
  if (name.startsWith('@')) {
    const withoutScope = name.slice(1).split('@')[0];
    name = withoutScope.split('/').join('-');
  } else {
    name = name.split('@')[0];
  }
  const slug = name
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return slug || 'server';
};

const nameHintFromCommand = (command: string, args: string[]): string => {
  const runner = command.split(/[\\/]/).pop() || command;
  if (['npx', 'npm', 'pnpm', 'bunx', 'bun'].includes(runner)) {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === '-p' || arg === '--package' || arg === '--registry') {
        i++;
        continue;
      }
      if (!arg.startsWith('-')) return packageNameToSlug(arg);
    }
    return 'server';
  }
  if (['uvx', 'uv', 'pipx'].includes(runner)) {
    const argsNoFlags = args.filter((a) => !a.startsWith('-'));
    if (argsNoFlags[0]) return packageNameToSlug(argsNoFlags[0]);
  }
  return packageNameToSlug(runner);
};

const hostSlug = (url: string): string => {
  try {
    return packageNameToSlug(new URL(url).hostname.replace(/\./g, '-'));
  } catch {
    return 'server';
  }
};

const ensureUniqueName = (candidate: string, used: Set<string>): string => {
  const base = candidate || 'server';
  let name = base;
  let suffix = 2;
  const has = (v: string) => used.has(v.toLowerCase());
  while (has(name)) {
    name = `${base}_${suffix}`;
    suffix++;
  }
  used.add(name.toLowerCase());
  return name;
};

const normalizeOne = (
  raw: unknown,
  key: string | undefined,
  usedNames: Set<string>,
  warnings: string[],
  repairedJson: boolean,
): SmartPasteItem | null => {
  let r: RawRecord;
  let commandLine: ParsedCommandLine | undefined;

  if (typeof raw === 'string') {
    try {
      commandLine = parseShellCommand(raw);
    } catch (error) {
      warnings.push(`${key || '未命名'}：无法解析命令行（${(error as Error).message}）`);
      return null;
    }
    r = {};
  } else if (isRecord(raw)) {
    r = raw;
  } else {
    warnings.push(`${key || '未命名'}：配置不是对象`);
    return null;
  }

  let displayName =
    typeof r.displayName === 'string' && r.displayName.trim() ? r.displayName.trim() : '';
  const rawNameField = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '';
  const keyText = key ? key.trim() : '';

  if (!displayName) {
    if (rawNameField && !isValidServerName(rawNameField)) displayName = rawNameField;
    else if (keyText && !isValidServerName(keyText)) displayName = keyText;
  }

  const typeRaw = typeof r.type === 'string' ? r.type.toLowerCase().trim() : '';
  let type: SmartPasteServerType;
  if (['http', 'streamablehttp', 'streamable_http', 'streamable-http'].includes(typeRaw)) {
    type = 'streamable-http';
  } else if (typeRaw === 'sse') {
    type = 'sse';
  } else if (typeRaw === 'stdio') {
    type = 'stdio';
  } else if (r.command || commandLine) {
    type = 'stdio';
  } else if (r.url) {
    type = 'streamable-http';
  } else {
    warnings.push(`${displayName || keyText || '未命名'}：缺少 command 或 url，已跳过`);
    return null;
  }

  const config: Partial<ServerConfig> = { type };

  if (type === 'stdio') {
    let command = commandLine ? commandLine.command : String(r.command || '').trim();
    let args = commandLine
      ? [...commandLine.args]
      : Array.isArray(r.args)
        ? r.args.map((v) => String(v))
        : [];
    const env = {
      ...(commandLine?.env || {}),
      ...(stringRecord(r.env) || {}),
    };

    if (!commandLine && /\s/.test(command)) {
      try {
        const parsedCommand = parseShellCommand(command);
        command = parsedCommand.command;
        args = [...parsedCommand.args, ...args];
        Object.assign(env, parsedCommand.env || {});
      } catch {
        // Leave as-is; validation below catches empty command.
      }
    }

    if (!command) {
      warnings.push(`${displayName || keyText || '未命名'}：stdio 缺少 command，已跳过`);
      return null;
    }
    config.command = command;
    config.args = args;
    if (Object.keys(env).length > 0) config.env = env;
  } else {
    const url = typeof r.url === 'string' ? r.url.trim() : '';
    if (!url) {
      warnings.push(`${displayName || keyText || '未命名'}：缺少 url，已跳过`);
      return null;
    }
    config.url = url;
    const headers = stringRecord(r.headers);
    if (headers) config.headers = headers;
  }

  let candidateName = '';
  if (rawNameField && isValidServerName(rawNameField)) candidateName = rawNameField;
  else if (!keyText || isValidServerName(keyText)) candidateName = keyText;

  const seedDisplay = displayName || candidateName || keyText;
  const fallbackHint =
    type === 'stdio'
      ? nameHintFromCommand(config.command || 'server', config.args || [])
      : hostSlug(config.url || '');

  const generatedBase = candidateName || (seedDisplay ? generateServerNameFromDisplayName(seedDisplay, []) : fallbackHint);
  const name = ensureUniqueName(generatedBase, usedNames);

  if (!displayName) {
    displayName = '';
  }

  return {
    name,
    displayName,
    type,
    config: { ...config, ...(displayName ? { displayName } : {}) },
    repairedJson,
  };
};

export const parseSmartPasteInput = (
  input: string,
  existingNames: Iterable<string> = [],
): SmartPasteResult => {
  const trimmed = input.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw new Error('请粘贴 JSON、mcp.json 或命令行后再解析');

  const usedNames = new Set<string>();
  for (const name of existingNames) usedNames.add(name.toLowerCase());

  const items: SmartPasteItem[] = [];
  const warnings: string[] = [];
  let repairedJson = false;

  const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('"');

  if (looksLikeJson) {
    const { value, repaired } = parseLooseJson(trimmed);
    repairedJson = repaired;

    if (typeof value === 'string') {
      const item = normalizeOne(value, undefined, usedNames, warnings, repaired);
      if (item) items.push(item);
    } else if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        const item = normalizeOne(entry, undefined, usedNames, warnings, repaired);
        if (item) items.push(item);
        else warnings.push(`数组第 ${index + 1} 项未导入`);
      });
    } else if (isRecord(value)) {
      if (isRecord(value.mcpServers)) {
        for (const [key, rawConfig] of Object.entries(value.mcpServers)) {
          const item = normalizeOne(rawConfig, key, usedNames, warnings, repaired);
          if (item) items.push(item);
        }
      } else if (value.command || value.url || value.type || value.args) {
        const item = normalizeOne(value, undefined, usedNames, warnings, repaired);
        if (item) items.push(item);
      } else {
        const entries = Object.entries(value);
        let matched = 0;
        for (const [key, rawConfig] of entries) {
          const item = normalizeOne(rawConfig, key, usedNames, warnings, repaired);
          if (item) {
            items.push(item);
            matched++;
          }
        }
        if (matched === 0 && items.length === 0) {
          throw new Error('未在 JSON 中找到服务器配置（支持 mcpServers 或单个 server 配置）');
        }
      }
    } else {
      throw new Error('JSON 内容不是服务器配置');
    }
  } else {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const lineCommands = lines.length > 1 && lines.every((line) => /^(npx|uvx|node|python|uv|bunx)\b/.test(line));
    if (lineCommands) {
      for (const line of lines) {
        const item = normalizeOne(line, undefined, usedNames, warnings, false);
        if (item) items.push(item);
      }
    } else {
      const item = normalizeOne(trimmed, undefined, usedNames, warnings, false);
      if (item) items.push(item);
    }
  }

  if (items.length === 0) {
    throw new Error(warnings[0] || '未识别出可用的服务器配置');
  }

  return { items, repairedJson, warnings };
};
