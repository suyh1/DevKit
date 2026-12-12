import { createReadStream, readFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { officialPlugins } from './official-plugins.mjs';
import { validateCatalog } from './plugin-catalog.mjs';

let baseline;
export function runtimeInfo(target) {
  // Minimal standalone deployments can omit the optional catalog entirely.
  if (!baseline) {
    try { baseline = validateCatalog(JSON.parse(readFileSync(new URL('../official-plugins.json', import.meta.url)))); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return;
    }
  }
  const id = 'ssh-node-' + target;
  const fallback = baseline.find(p => p.id === id);
  if (!fallback) return;
  const item = officialPlugins?.current(id) || officialPlugins?.list().find(p => p.id === id) || fallback;
  return { sha256: item.nodeSha256, version: item.nodeVersion };
}

export async function sshNodeAsset(target) {
  const id = 'ssh-node-' + target;
  const runtime = runtimeInfo(target);
  if (!runtime || !officialPlugins?.has(id)) return null;
  const store = officialPlugins;
  return { ...runtime, withPlugin: fn => store.withPlugin(id, fn), stream: () => {
    if (store.current(id)?.nodeSha256 !== runtime.sha256) throw new Error('运行时已更新，请重新尝试部署。');
    const source = createReadStream(store.file(id, 'runtime.gz')), gunzip = createGunzip();
    source.on('error', error => gunzip.destroy(error));
    gunzip.once('close', () => source.destroy());
    return source.pipe(gunzip);
  } };
}
