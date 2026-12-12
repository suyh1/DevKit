import { workspaceProvider } from '../shared/workspace-plugins.mjs';
import { finished } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { officialPlugins } from './official-plugins.mjs';
import { atomicFile } from './atomic-file.mjs';
import { configGroup } from './config-layout.mjs';
import { openSharedFile, isInside } from './file-share-browser.mjs';
import { sshCall } from './lan-ssh.mjs';
import { useSftp } from './lan-sftp.mjs';
import { localFileTimestamp } from '../shared/file-timestamp.mjs';

const id = workspaceProvider('project-archive');
async function load(file, directory, lan, roots) {
  const [{ createProjectArchive }, { ZipFile }, { ZipWriter, SplitDataWriter }] = await Promise.all([
    import(pathToFileURL(file).href), import('yazl'), import('@zip.js/zip.js'),
  ]);
  const service = await createProjectArchive(directory, lan, {
    configGroup, atomicFile, openSharedFile, isInside, localFileTimestamp, sshCall, useSftp,
    zip: { ZipFile, ZipWriter, SplitDataWriter },
  });
  try {
    for (const root of roots) {
      const existing = (await service.request('get')).roots;
      if (!existing.some(r => r.path === root.path && r.hostId === (root.hostId || '')))
        await service.request('add-root', root);
    }
    return service;
  } catch (error) {
    await service.close();
    throw error;
  }
}

export function createProjectArchive(directory, lan, plugins = officialPlugins, roots = []) {
  let loading, file, closed = false, closing = Promise.resolve();
  const pending = new Set();
  function unload() {
    if (!loading) return;
    const previous = loading;
    loading = undefined;
    closing = previous.then(service => service.close(), () => {});
  }
  const unsubscribe = plugins?.onChange(() => {
    if (loading && (!plugins.has(id) || file !== plugins.file(id, 'server/project-archive.mjs'))) unload();
  });
  const available = () => !closed && !!plugins?.has(id);
  async function invoke(method, args) {
    if (!available()) throw Object.assign(new Error('请在主机上安装并启用「代码项目打包」插件。'), { status: 404 });
    const response = Promise.withResolvers();
    const lease = plugins.withPlugin(id, async () => {
      if (closed) throw Error('打包服务已关闭。');
      const next = plugins.file(id, 'server/project-archive.mjs');
      if (next !== file) { unload(); file = next; }
      loading ??= closing.then(() => load(next, directory, lan, roots)).catch(error => {
        loading = undefined;
        throw error;
      });
      const service = await loading;
      const result = await service[method](...args);
      // Keep the version pinned after the HTTP/IPC reply while a job or download is running.
      if (method === 'download') {
        response.resolve(result);
        await finished(result.stream, { cleanup: true });
      } else if (args[0] === 'start') {
        response.resolve(result);
        await service.completion(result.id);
      }
      return result;
    });
    pending.add(lease);
    lease.then(response.resolve, response.reject).finally(() => pending.delete(lease));
    return response.promise;
  }
  return {
    get available() { return available(); },
    request: (...args) => invoke('request', args),
    download: (...args) => invoke('download', args),
    async close() {
      closed = true;
      unsubscribe?.();
      unload();
      await closing;
      await Promise.allSettled(pending);
    },
  };
}
