import { useEffect, useMemo, useRef, useState } from 'react';
import { findTaskAction, isTaskQuery, normalizeActionQuery } from './task-discovery';
import { requestedText } from './task-language';
import { useOfficialPlugins, openPluginManager, pluginAssetUrl } from './official-plugins';
import { getTaskSemanticScores, setSearchWorker } from './task-semantic';
import type { Suggestion } from './detection';

// Keep direct matches synchronous. Only unresolved task descriptions need inference.
export function useTaskSuggestion(query: string) {
  const direct = useMemo(() => query ? findTaskAction(query) : undefined, [query]);
  const modelInput = !direct && isTaskQuery(query) ? requestedText(normalizeActionQuery(query)) : '';
  const { searchId, plugins } = useOfficialPlugins();
  const url = searchId ? pluginAssetUrl(searchId, 'worker.js') : '';
  useEffect(() => setSearchWorker(url), [url]);
  const optional = !url && isTaskQuery(modelInput) ? plugins.find(p => p.capability === 'task-search-v1') : undefined;
  const needsModel = !!url && isTaskQuery(modelInput);
  const [attempt, setAttempt] = useState(0);
  const retryFor = useRef('');
  const [resolved, setResolved] = useState<{ url: string; query: string; attempt: number; unavailable: boolean; action?: Suggestion }>();

  useEffect(() => {
    if (!needsModel) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        const retry = retryFor.current === query;
        retryFor.current = '';
        const scores = await getTaskSemanticScores(modelInput, retry);
        if (current) setResolved({ url, query, attempt, unavailable: !scores, action: scores ? findTaskAction(query, scores) : undefined });
      } catch {
        if (current) setResolved({ url, query, attempt, unavailable: true });
      }
    }, 160);
    return () => { current = false; window.clearTimeout(timer); };
  }, [needsModel, query, modelInput, attempt, url]);

  const cached = needsModel && resolved?.url === url && resolved.query === query && resolved.attempt === attempt;
  return { action: direct ?? (cached ? resolved.action : undefined), pending: needsModel && !cached,
    offerSearch: optional ? () => openPluginManager(optional.id) : undefined,
    unavailable: needsModel && cached && resolved.unavailable,
    retry: () => { retryFor.current = query; setAttempt(previous => previous + 1); } };
}
