import { workspaceProvider } from '../shared/workspace-plugins.mjs';
import { pathToFileURL } from 'node:url';
import { officialPlugins } from './official-plugins.mjs';
import { fail } from './collab-record.mjs';

// Storage and authorization live in the host. The optional service shares the
// existing HTTP listener and acquires a lease for the whole request, including
// simulated delays and any queued dataset writes.
export function createMockHost(current, mutate, plugins = officialPlugins) {
  const id = workspaceProvider('mock'), pending = new Set();
  let loaded, file, closed = false;
  function available(publicRequest = false) {
    if (closed || !plugins?.has(id))
      fail(404, publicRequest ? '模拟接口尚未发布或地址已失效。' : '请在主机安装并启用「Mock 数据与接口」插件。');
  }
  async function run(method, args) {
    available(method === 'serve');
    const job = plugins.withPlugin(id, async () => {
      const entry = plugins.file(id, 'server/mock-service.mjs');
      if (entry !== file) { loaded = undefined; file = entry; }
      loaded ??= import(pathToFileURL(entry).href).then(module =>
        module.createMockService(current, (input, authorize) => mutate(module.mutateDataset, input, authorize))
      ).catch(() => {
        loaded = undefined;
        fail(503, '无法加载「Mock 数据与接口」插件，请在主机重新安装后重试。');
      });
      const service = await loaded;
      return service[method](...args);
    });
    pending.add(job);
    try { return await job; }
    finally { pending.delete(job); }
  }
  return {
    available,
    request: args => run('request', [args]),
    serve: (...args) => run('serve', args),
    async close() {
      closed = true;
      await Promise.allSettled(pending);
      loaded = undefined;
    },
  };
}
