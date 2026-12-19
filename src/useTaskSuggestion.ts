import { useActiveCatalog } from './active-catalog';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findTaskAction, isTaskQuery, normalizeActionQuery } from './task-discovery';
import { requestedText } from './task-language';
import { useOfficialPlugins, pluginAssetUrl } from './official-plugins';
import { getTaskSemanticScores, setSearchWorker } from './task-semantic';
import type { Suggestion } from './detection';

// Keep direct matches synchronous. Only unresolved task descriptions need inference.
export function useTaskSuggestion(query: string) {
  const { searchId, desktop, revisions } = useOfficialPlugins();
  const direct = useMemo(() => query ? findTaskAction(query) : undefined, [query, searchId, desktop, revisions]);
  const modelInput = !direct && isTaskQuery(query) ? requestedText(normalizeActionQuery(query)) : '';
  const { accepts } = useActiveCatalog();
  const url = searchId ? pluginAssetUrl(searchId, 'worker.js') : '';
  useEffect(() => setSearchWorker(url), [url]);
  const needsModel = !!url && isTaskQuery(modelInput);
  const [attempt, setAttempt] = useState(0);
  const retryFor = useRef('');
  const [resolved, setResolved] = useState<{ revisions: typeof revisions; url: string; query: string; attempt: number; unavailable: boolean; action?: Suggestion }>();

  useEffect(() => {
    if (!needsModel) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        const retry = retryFor.current === query;
        retryFor.current = '';
        const scores = await getTaskSemanticScores(modelInput, retry);
        if (current) setResolved({ revisions, url, query, attempt, unavailable: !scores, action: scores ? findTaskAction(query, scores) : undefined });
      } catch {
        if (current) setResolved({ revisions, url, query, attempt, unavailable: true });
      }
    }, 160);
    return () => { current = false; window.clearTimeout(timer); };
  }, [needsModel, query, modelInput, attempt, url, revisions]);

  const cached = needsModel && resolved?.url === url && resolved.revisions === revisions && resolved.query === query && resolved.attempt === attempt;
  const action = direct ?? (cached ? resolved.action : undefined);
  return { action: action && accepts(action) ? action : undefined, pending: needsModel && !cached,
    unavailable: needsModel && cached && resolved.unavailable,
    retry: () => { retryFor.current = query; setAttempt(previous => previous + 1); } };
}
