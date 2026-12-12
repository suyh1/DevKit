import { pluginContract } from './plugin-catalog.mjs';
import { readFile } from 'node:fs/promises';

const { id } = pluginContract('features', 'linux-manual');
const folder = 'Linux 命令大全';

// 3.5.0 copied every bundled chapter into the document store on the first save.
// Edited chapters and their revisions belong to the user and keep their links.
export function splitLegacyManual(data) {
  if (Object.hasOwn(data, 'manualIds')) return data;
  const bundled = page => /^linux-[a-z]+$/.test(page.id) && page.folder === folder &&
    page.revision === 1 && !page.history.length && page.actor === 'DevKit' &&
    page.updated === '2026-11-25T04:08:33.000Z';
  const manualIds = data.pages.filter(bundled).map(page => page.id);
  const pages = data.pages.filter(page => !bundled(page));
  const folders = (data.folders ?? []).filter(name => name !== folder || pages.some(page => page.folder === folder));
  // Preserve deletions in legacy installations, including an intentionally empty manual.
  return { pages, folders, manualIds };
}

export function createManualReader(plugins) {
  let cached;
  return async function readManual() {
    try {
      const plugin = plugins?.current(id);
      if (!plugin) return;
      if (cached?.revision === plugin.sha256) return cached;
      return await plugins.withPlugin(id, async () => {
        const revision = plugins.current(id).sha256;
        const manual = JSON.parse(await readFile(plugins.file(id, 'manual.json'), 'utf8'));
        const ids = new Set();
        if (!Number.isFinite(Date.parse(manual.updated)) || !manual.pages?.length) throw Error();
        const pages = manual.pages.map(({ id, title, body }) => {
          if (!/^linux-[a-z]+$/.test(id) || ids.has(id) || typeof body !== 'string' || body.length > 120000 ||
              typeof title !== 'string' || title.length > 120) throw Error();
          ids.add(id);
          return { id, folder, title, body, project: '', tags: ['Linux'], actor: 'DevKit', revision: 1, updated: manual.updated };
        });
        return cached = { pages, revision };
      });
    } catch {
      return { pages: [], error: '暂时无法读取 Linux 命令手册，请刷新或重新安装插件。自建文档仍可使用。' };
    }
  };
}
