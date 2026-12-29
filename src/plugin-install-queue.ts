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

// A linked switch is one host transaction. Either side may appear first in the
// list, and a partner can also have been selected as an independent update.
function transactions(rows: OfficialPlugin[]) {
  const owners = new Map<string, OfficialPlugin>();
  const selected = new Map(rows.map(row => [row.id, row]));
  const processed = new Set<OfficialPlugin['linkedUpdates']>();
  for (const row of rows.filter(p => p.linkedUpdates?.length)
    .sort((a, b) => b.linkedUpdates!.length - a.linkedUpdates!.length)) {
    if (processed.has(row.linkedUpdates) && owners.has(row.id)) continue;
    processed.add(row.linkedUpdates);
    const group = [row, ...row.linkedUpdates!];
    const owner = owners.get(row.id);
    for (const p of group) {
      const existing = selected.get(p.id);
      if ((existing && (existing.sha256 !== p.sha256 || existing.version !== p.version)) || owners.get(p.id) !== owner)
        throw new Error('联动更新范围或版本已变化，请重新扫描并确认。');
    }
    if (!owner) for (const p of group) owners.set(p.id, row);
  }
  const jobs = new Map<OfficialPlugin, OfficialPlugin[]>();
  for (const p of rows) {
    const owner = owners.get(p.id) ?? p;
    if (!jobs.has(owner)) jobs.set(owner, []);
    jobs.get(owner)!.push(p);
  }
  return jobs;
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
      for (const [plugin, members] of transactions(rows)) {
        publish({ source, location, total, current: plugin, results: [...results] });
        try {
          await install(plugin);
          for (const member of members) results.push({ plugin: member });
        } catch (failure) {
          const error = (failure as Error)?.message || '插件安装失败，请重新扫描后重试。';
          for (const member of members) results.push({ plugin: member, error });
        }
      }
      publish({ source, location, total, results });
      return results;
    },
  };
}

export const installQueue = createInstallQueue();
