import { officialPlugins } from './official-plugins.mjs';

// A session can outlive the HTTP or IPC request that started it. Wait for the
// store's cross-process lock before opening resources, then pin until close.
export async function acquireWorkspaceLease(id, plugins = officialPlugins) {
  if (!plugins) return () => {};
  const ready = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const lease = plugins.withPlugin(id, () => {
    ready.resolve();
    return closed.promise;
  });
  lease.catch(ready.reject);
  await ready.promise;
  return () => {
    closed.resolve();
    return lease;
  };
}
