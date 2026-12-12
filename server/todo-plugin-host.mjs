import { workspaceProvider } from '../shared/workspace-plugins.mjs';
import { pathToFileURL } from 'node:url';
import { officialPlugins } from './official-plugins.mjs';

export function createTodoPluginHost(directory, plugins = officialPlugins) {
  const id = workspaceProvider('project-todos');
  const requests = new Set();
  let loading, loadedFile, closed = false;
  const unsubscribe = plugins.onChange(() => {
    // Uninstall/disable cannot run while requests are pinned. Re-installation
    // reopens the data from the config directory, independently of package files.
    if (!plugins.has(id)) loading = undefined;
  });
  return {
    get available() { return !closed && plugins.has(id); },
    request(...args) {
      if (closed || !plugins.has(id)) throw Object.assign(new Error('请先在插件管理中安装并启用「待办清单」。'), { status: 404 });
      const request = plugins.withPlugin(id, async () => {
        const file = plugins.file(id, 'server/todo-lists.mjs');
        if (file !== loadedFile) {
          loadedFile = file;
          loading = undefined;
        }
        loading ??= import(pathToFileURL(file).href)
          .then(module => module.createTodoLists(directory))
          .catch(error => { loading = undefined; throw error; });
        return (await loading).request(...args);
      });
      requests.add(request);
      return request.finally(() => requests.delete(request));
    },
    async close() {
      closed = true;
      unsubscribe();
      await Promise.allSettled(requests);
      await (await loading)?.close();
    },
  };
}
