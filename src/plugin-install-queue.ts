import type { OfficialPlugin } from './official-plugins';

type Result = { plugin: OfficialPlugin; error?: string };
type Batch = {
  source: 'offline' | 'lan';
  location: string;
  total: number;
  current?: OfficialPlugin;
  results: Result[];
};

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
      const rows = selection.map(row => ({ ...row }));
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
