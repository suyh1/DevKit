import { jsonTree, type JsonNode } from '../result-model';
import { pathNode } from './record-source';

// Same syntax as localeRows. Quoted segments can contain dots, brackets,
// backslashes, quotes, or the empty string. Numeric segments are array indices.
export function localePath(path: string) {
  const parts: (number | string)[] = [];
  const pattern = /\[(\d+|"(?:\\.|[^"\\])*")\]|\.?([^.[\]]+)/gy;
  while (pattern.lastIndex < path.length) {
    const next = pattern.exec(path);
    if (!next) throw Error('无法识别键路径，请编辑译文原文。');
    parts.push(next[1] !== undefined ? JSON.parse(next[1]) : next[2]);
  }
  return parts;
}

export function resourceRoot(raw: string) {
  return jsonTree(raw, { length: raw.length, nodes: raw.length, depth: 200 });
}

export function resourceSpan(root: JsonNode | undefined, path: string) {
  return pathNode(root, localePath(path).map(String));
}

// Edit the selected token in place. Do not parse/stringify the whole file:
// translations can sit next to large integer IDs or differently indented blocks.
export function applyTranslation(raw: string, path: string, text: string) {
  let node = resourceRoot(raw);
  const parts = localePath(path);
  const quoted = JSON.stringify(text);
  function member(key: string | number, value: string) {
    return typeof key === 'string' ? JSON.stringify(key) + ': ' + value : value;
  }
  const gap = () => Error('请先补齐前面的数组项，或直接编辑译文原文。');
  for (let i = 0; i < parts.length; i++) {
    const key = parts[i];
    if (node.kind !== (typeof key === 'number' ? 'array' : 'object'))
      throw Error('上级字段的类型不一致，请先核对译文原文。');
    const child = pathNode(node, [String(key)]);
    if (child) {
      node = child;
      continue;
    }
    if (typeof key === 'number' && key !== node.children.length) throw gap();
    let value = quoted;
    for (let j = parts.length - 1; j > i; j--) {
      const key = parts[j];
      if (typeof key === 'number' && key !== 0) throw gap();
      value = typeof key === 'string' ? '{' + member(key, value) + '}' : '[' + value + ']';
    }
    const last = node.children.at(-1)?.node;
    const pos = last?.end ?? node.start + 1;
    const newline = node.raw.match(/\r?\n/);
    let pad = last && /,\s/.test(node.raw) ? ' ' : '';
    if (newline) {
      const indent = node.raw.match(/(?:\r?\n)([ \t]*)\S/)?.[1] ?? '';
      pad = newline[0] + indent + (last ? '' : '  ');
    }
    return raw.slice(0, pos) + (last ? ',' : '') + pad + member(key, value) + raw.slice(pos);
  }
  if (node.kind !== 'value') throw Error('该路径下仍有子项，请直接编辑原文核对结构。');
  return raw.slice(0, node.start) + quoted + raw.slice(node.end);
}

export function localeName(name: string | undefined, raw: string) {
  const tag = name?.match(
    /(?:^|[./_\\-])([a-z]{2,3}(?:[-_](?:[A-Za-z]{4}[-_])?(?:[A-Z]{2}|\d{3}))?)(?=\.json$|$)/i,
  )?.[1];
  if (tag) {
    try {
      const code = Intl.getCanonicalLocales(tag.replaceAll('_', '-'))[0];
      const label = new Intl.DisplayNames('zh-CN', { type: 'language', fallback: 'none' }).of(code);
      if (label) return label + ' · ' + code;
    } catch {
      /* A file name does not have to be a locale tag. */
    }
  }
  const part = raw.slice(0, 8192);
  if (/[\u4e00-\u9fff]/.test(part)) return '中文';
  return '';
}

export function englishSuggestion(text: string) {
  // Only offer local, literal unit substitutions. Never send messages out.
  const match = text.match(/^(\{\s*[\w.-]+\s*\})\s*(项|条|件|个文件|天|秒|分钟|人)$/u);
  const units: Record<string, string> = {
    项: 'items',
    条: 'records',
    件: 'items',
    个文件: 'files',
    天: 'days',
    秒: 'seconds',
    分钟: 'minutes',
    人: 'people',
  };
  return match ? match[1] + ' ' + units[match[2]] : '';
}

export const parameterPattern = /(\{\s*[\w.-]+\s*(?=[,}])\}?)/gu;
export function correctedParameter(source: string, translation: string) {
  const names = (s: string) => new Set(Array.from(s.matchAll(parameterPattern), (m) => m[0].replace(/[{}\s]/g, '')));
  const a = names(source),
    b = names(translation);
  const missing = [...a].filter((k) => !b.has(k)),
    extra = [...b].filter((k) => !a.has(k));
  if (missing.length !== 1 || extra.length !== 1) return '';
  return translation.replace(parameterPattern, (token) =>
    token.replace(/[\w.-]+/, (name) => (name === extra[0] ? missing[0] : name)),
  );
}
