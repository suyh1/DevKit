import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { officialPlugins } from './official-plugins.mjs';
import { pluginContract } from './plugin-catalog.mjs';

export function runtimeInfo(target,store = officialPlugins) {
  // An existing deployment can still be reused when its local package is gone.
  const fallback = pluginContract(store?.list(), 'features', adapterTypes.nodeRuntime, target);
  if (!fallback) return;
  const { id } = fallback;
  const item = store?.current?.(id) || fallback;
  return { id, sha256: item.nodeSha256, version: item.nodeVersion };
}

export async function sshNodeAsset(target) {
  const id = pluginContract(officialPlugins?.list(), 'features', adapterTypes.nodeRuntime, target)?.id;
  if (!id || !officialPlugins?.has(id)) return null;
  const runtime = runtimeInfo(target);
  const store = officialPlugins;
  return { ...runtime, withPlugin: fn => store.withPlugin(id, fn), stream: () => {
    if (store.current(id)?.nodeSha256 !== runtime.sha256) throw new Error('运行时已更新，请重新尝试部署。');
    const source = createReadStream(store.file(id, 'runtime.gz')), gunzip = createGunzip();
    source.on('error', error => gunzip.destroy(error));
    gunzip.once('close', () => source.destroy());
    return source.pipe(gunzip);
  } };
}
