import type { OfficialPlugin } from './official-plugins';

type Result = { plugin: OfficialPlugin; error?: string };
type Batch = {
  source: 'offline' | 'lan';
  location: string;
  total: number;
  current?: OfficialPlugin;
  results: Result[];
};

// Grouping by category can put a consumer before its provider. Order only the
// supplied rows. Missing, ambiguous or cyclic capabilities stay host decisions.
export function orderByDependencies(rows: OfficialPlugin[]) {
  const offers = new Map<string, { provider: OfficialPlugin; version: number } | undefined>();
  for (const provider of rows) for (const { id, version } of provider.provides ?? []) {
    offers.set(id, offers.has(id) ? undefined : { provider, version });
  }
  if (!offers.size) return rows;
  const pending = [...rows].reverse();
  const visited = new Set<OfficialPlugin>(), ordered = new Set<OfficialPlugin>();
  while (pending.length) {
    const row = pending[pending.length - 1];
    if (visited.has(row)) {
      pending.pop();
      ordered.add(row);
      continue;
    }
    visited.add(row);
    const rules = row.requires ?? [];
    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i], offer = offers.get(rule.id);
      if (!rule.optional && offer && rule.min <= offer.version && offer.version <= rule.max &&
          !visited.has(offer.provider)) pending.push(offer.provider);
    }
  }
  return [...ordered];
}

// One desktop session owns the queue. Navigation only changes its subscribers.
export function createInstallQueue() {
  let batch: Batch | undefined;
  const listeners = new Set<() => void>();
  function publish(next?: Batch) {
    batch = next;
    for (const notify of listeners) notify();
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => batch,
    dismiss() { if (!batch?.current) publish(); },
    async start(source: Batch['source'], location: string, selection: OfficialPlugin[], install: (plugin: OfficialPlugin) => Promise<void>) {
      if (batch?.current) throw new Error('请等待当前安装完成。');
      const rows = orderByDependencies(selection).map(row => ({ ...row }));
      const results: Result[] = [];
      const total = rows.length;
      for (const plugin of rows) {
        publish({ source, location, total, current: plugin, results: [...results] });
        try {
          await install(plugin);
          results.push({ plugin });
        } catch (failure) {
          results.push({ plugin, error: (failure as Error)?.message || '插件安装失败，请重新扫描后重试。' });
        }
      }
      publish({ source, location, total, results });
      return results;
    },
  };
}

export const installQueue = createInstallQueue();
