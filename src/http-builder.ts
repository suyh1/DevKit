import { jsonObjectFields } from './result-model.ts';

export type HttpRow = { key: string; value: string; enabled: boolean };
export const blankHttpRow = (): HttpRow => ({ key: '', value: '', enabled: true });
function requestFields(source: string) {
  source ||= '{}';
  return { source, fields: jsonObjectFields(source, true) };
}
type RequestFields = ReturnType<typeof requestFields> & { headers?: HttpRow[] };
type RequestSource = string | RequestFields;
const indexed = (config: RequestSource): RequestFields => typeof config === 'string' ? requestFields(config) : config;

function requestHeaders(draft: RequestFields) {
  if (draft.headers) return draft.headers;
  const raw = draft.fields.get('headers')?.raw;
  if (!raw) return [];
  return Array.from(jsonObjectFields(raw, true), ([key, node]) => {
    const value: unknown = JSON.parse(node.raw);
    if (typeof value !== 'string') throw new Error('请求头值必须为字符串。');
    return { key, value, enabled: true };
  });
}

function readRequest(source: string, advanced: boolean) {
  const draft = requestFields(source);
  const headers = advanced ? requestHeaders(draft) : undefined;
  const field = (name: string): unknown => JSON.parse(draft.fields.get(name)?.raw ?? 'null');
  return { ...draft, headers, method: field('method'), url: field('url') };
}

// One entry per mounted form. A body edit validates its result before publishing
// it, so the render and the form synchronisation can reuse the same field spans.
export function createRequestReader(advanced: boolean) {
  let draft: ReturnType<typeof readRequest> | undefined;
  return (source: string) => {
    if (draft?.source !== (source || '{}')) {
      draft = undefined;
      draft = readRequest(source, advanced);
    }
    return draft;
  };
}

// Splice each existing value at its original offsets, then append missing fields.
// This also works when headers precede the body or the input object is empty.
function patchRaw({ source, fields }: RequestFields, values: Record<string, string>) {
  const edits: { start: number; end: number; raw: string }[] = [];
  const missing: string[] = [];
  for (const [key, raw] of Object.entries(values)) {
    const field = fields.get(key);
    if (field) edits.push({ start: field.start, end: field.end, raw });
    else missing.push(JSON.stringify(key) + ': ' + raw);
  }
  if (missing.length) {
    const end = source.lastIndexOf('}');
    edits.push({ start: end, end, raw: (fields.size ? ',' : '') + '\n  ' + missing.join(',\n  ') + '\n' });
  }
  for (const edit of edits.sort((a, b) => b.start - a.start))
    source = source.slice(0, edit.start) + edit.raw + source.slice(edit.end);
  return source;
}
export function withRequestField(config: RequestFields, key: string, value: string) {
  return patchRaw(config, { [key]: JSON.stringify(value) });
}
// The generator keeps the detached payload only in the mounted form. Its JSON,
// clipboard, debug handoff and downloads must agree about an empty GET/HEAD.
export function generatorMethod(config: RequestFields, method: string, previousBody?: string) {
  const updates:Record<string,string> = {method:JSON.stringify(method)};
  const raw = config.fields.get('body')?.raw;
  let detached = previousBody;
  if (method === 'GET' || method === 'HEAD') {
    if (raw && raw !== 'null') {
      detached = raw;
      updates.body = 'null';
    }
  } else if (detached !== undefined) {
    // Only a body from this form, at its original validated JSON span, may be restored.
    JSON.parse(detached);
    if (raw === 'null') updates.body = detached;
    detached = undefined;
  }
  return {source:patchRaw(config,updates),detached};
}
export function queryRows(url: string): HttpRow[] {
  const query = url.split('#')[0].split('?').slice(1).join('?');
  return [...new URLSearchParams(query)].map(([key, value]) => ({ key, value, enabled: true }));
}
export function withQueryRows(url: string, rows: HttpRow[]): string {
  const hash = url.indexOf('#'),
    fragment = hash < 0 ? '' : url.slice(hash);
  const base = (hash < 0 ? url : url.slice(0, hash)).split('?')[0];
  const query = new URLSearchParams(rows.filter((row) => row.enabled && row.key).map((row) => [row.key, row.value])).toString();
  return base + (query ? '?' + query : '') + fragment;
}
export function withHeaderRows(config: RequestSource, rows: HttpRow[]): string {
  return patchRaw(indexed(config), { headers: JSON.stringify(httpHeaderEntries(rows), null, 2) });
}
export function httpHeaderEntries(rows: HttpRow[]): Record<string, string> {
  const names = new Set<string>();
  const entries = rows
    .filter((row) => row.enabled && row.key)
    .map((row) => {
      if (names.has(row.key.toLowerCase())) throw new Error('请求头名称重复（忽略大小写）。');
      names.add(row.key.toLowerCase());
      return [row.key, row.value];
    });
  return Object.fromEntries(entries);
}
export function withAuthorization(config: RequestSource, authorization: string): string {
  const draft = indexed(config);
  const rows = requestHeaders(draft).filter(row => row.key.toLowerCase() !== 'authorization');
  if (authorization) rows.push({ key: 'Authorization', value: authorization, enabled: true });
  return withHeaderRows(draft, rows);
}
export function basicAuthorization(username: string, password: string): string {
  if (username.includes(':')) throw new Error('Basic 用户名不能包含冒号。');
  return 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(username + ':' + password)));
}
export function withHttpBody(config: RequestSource, body: string, kind: 'json' | 'text' | 'form'): string {
  // Keep the raw JSON span so large numbers never pass through JS Number.
  const draft = indexed(config);
  let raw: string | undefined;
  if (kind === 'json' && body.trim()) {
    try {
      const parsed: unknown = JSON.parse(body);
      raw = typeof parsed === 'string' ? JSON.stringify(body) : body;
    } catch {
      /* Invalid JSON can be sent verbatim for API validation tests. */
    }
  }
  const updates: Record<string, string> = { body: raw ?? JSON.stringify(body) };
  const current = requestHeaders(draft);
  const headers = current.filter(row => row.key.toLowerCase() !== 'content-type');
  headers.push({
    key: 'Content-Type',
    value: kind === 'json' ? 'application/json' : kind === 'form' ? 'application/x-www-form-urlencoded' : 'text/plain',
    enabled: true
  });
  const entries = httpHeaderEntries(headers);
  if (current.length !== headers.length || !current.some(row =>
    row.key.toLowerCase() === 'content-type' && row.value === entries['Content-Type'])) {
    updates.headers = JSON.stringify(entries, null, 2);
  }
  return patchRaw(draft, updates);
}
