import { useEffect, useMemo, useState } from 'react';
import type { HttpResponse } from './http-model';
import { formatJson } from './json-format';
import { readJsonPreview } from './json-view-model';

export function indexHeaders(rows: HttpResponse['headers']) {
  return rows.map(row => ({ row, text: row.join(': ').toLowerCase() }));
}

export function useResponseView(response: HttpResponse | null, pretty: boolean, filter: string, showBody = true) {
  const index = useMemo(() => indexHeaders(response?.headers ?? []), [response]);
  const headers = useMemo(() => {
    const term = filter.toLowerCase();
    return index.filter(entry => entry.text.includes(term)).map(entry => entry.row);
  }, [index, filter]);
  const raw = response?.body ?? '';
  const json = useMemo(() => showBody && response && !response.binary ? readJsonPreview(response.body) : null, [response, showBody]);
  const source = !response?.binary && raw.length <= 1_000_000 && /^\s*[[{]/.test(raw) ? raw : '';
  const small = useMemo(() => {
    if (!showBody || !pretty || !source || source.length > 128_000) return;
    try { return formatJson(source, { indent: '2' }); } catch { return; }
  }, [source, showBody, pretty]);
  const [cache, setCache] = useState<{ source: string; result: string | null }>();
  const cached = cache?.source === source;
  const pending = !!(showBody && pretty && source.length > 128_000 && !cached);
  useEffect(() => {
    if (!pending) return;
    let worker: Worker | undefined;
    let cancelled = false;
    const finish = (result: string | null) => {
      worker?.terminate();
      if (cancelled) return;
      setCache({ source, result });
    };
    try {
      worker = new Worker(new URL('./response-format.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = event => finish(event.data);
      worker.onerror = () => finish(null);
      worker.postMessage(source);
    } catch {
      finish(null);
      return;
    }
    return () => { cancelled = true; worker?.terminate(); };
  }, [source, pending]);
  useEffect(() => { if (!cached && cache) setCache(undefined); }, [cache, cached]);
  const body = pretty ? small ?? (cached && cache ? cache.result : null) ?? raw : raw;
  return { headers, json, body, pending };
}
