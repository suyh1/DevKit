import { groupQuery } from '../query-parameters';
import type { Span } from './codec-links';

export type Parameter = Span & {
  key: string;
  value: string;
  pair: string;
  rawValue: string | undefined;
  number: number;
  occurrence: number;
  total: number;
};

export function queryPart(text: string, address = false) {
  const start = address ? text.indexOf('?') + 1 : text.length - text.trimStart().length;
  const hash = address ? text.indexOf('#') : -1;
  if (address && (!start || (hash !== -1 && hash < start))) return { text: '', offset: 0 };
  const offset = start + Number(!address && text[start] === '?');
  return { text: text.slice(offset, hash < 0 ? text.trimEnd().length : hash), offset };
}

export function parameters(source: string, address = false) {
  const { text, offset } = queryPart(source, address);
  const rows: Parameter[] = [];
  const seen = new Map<string, number>();
  const values = new URLSearchParams(text).entries();
  for (const match of text.matchAll(/[^&]+/g)) {
    const [pair] = match;
    const item = values.next();
    if (item.done) break;
    const [key, value] = item.value;
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    const equals = pair.indexOf('=');
    const from = offset + match.index!;
    rows.push({
      key,
      value,
      from,
      to: from + pair.length,
      pair,
      rawValue: equals < 0 ? undefined : pair.slice(equals + 1),
      number: rows.length + 1,
      occurrence,
      total: 0,
    });
  }
  for (const row of rows) row.total = seen.get(row.key)!;
  return rows;
}

export function addressParts(text: string) {
  const source = text.trim();
  const offset = text.length - text.trimStart().length;
  const protocolEnd = source.indexOf(':') + 1;
  const hash = source.indexOf('#');
  const end = hash < 0 ? source.length : hash;
  const query = source.slice(0, end).indexOf('?');
  const pathEnd = query < 0 ? end : query;
  const network = source.slice(protocolEnd, protocolEnd + 2) === '//';
  const netStart = protocolEnd + (network ? 2 : 0);
  const slash = source.slice(netStart, pathEnd).search(/[\\/]/);
  const netEnd = network ? (slash < 0 ? pathEnd : netStart + slash) : netStart;
  const host = netStart + source.slice(netStart, netEnd).lastIndexOf('@') + 1;
  const colon = source.lastIndexOf(':', netEnd - 1);
  const port = colon >= host && colon > source.lastIndexOf(']', netEnd - 1) ? colon : netEnd;
  const span = (from: number, to: number) =>
    from >= 0 && to > from ? { from: from + offset, to: to + offset } : undefined;
  return {
    protocol: span(0, protocolEnd),
    hostname: span(host, port),
    port: span(port + 1, netEnd),
    pathname: span(netEnd, pathEnd),
    search: span(query, end),
    hash: span(hash, source.length),
  };
}

export const parameterName = (row: Parameter) => (row.key || '空键名') + (row.total > 1 ? ' · ' + row.occurrence : '');
export const parameterValue = (row: Parameter) =>
  row.value || (row.rawValue === undefined ? '未提供值' : '空字符串 ""');


// Form decoding must see the original escapes to distinguish '+' from '%2B'
// and a literal '&' from '%26'. An encoded full URL has one outer layer.
export function urlTransfer(source: string, decoded: string) {
  const address = (text: string) => /^[a-z][\w+.-]*:\/\//i.test(text.trim());
  const raw = address(source) || /[=&]/.test(source) ? source : address(decoded) || decoded.includes('=') ? decoded : source;
  const full = address(raw);
  const query = queryPart(raw, full).text;
  let comparison;
  if (/\+|%2b/i.test(query)) {
    try {
      comparison = { component: decodeURIComponent(query), form: decodeURIComponent(query.replace(/\+/g, ' ')) };
    } catch { /* Percent errors are reported by the URL tool. */ }
  }
  return { address: full ? raw : undefined, query, comparison };
}

export function groupedQueryPreview(rows: Parameter[]) {
  const grouped = groupQuery(rows.map(({ key, value }) => [key, value] as const));
  const query = new URLSearchParams();
  let reordered = false, index = 0;
  for (const [key, values] of Object.entries(grouped)) {
    for (const value of Array.isArray(values) ? values : [values]) {
      if (rows[index++].key !== key) reordered = true;
      query.append(key, value);
    }
  }
  return { query: query.toString(), reordered, bare: rows.filter(row => row.rawValue === undefined).length };
}
