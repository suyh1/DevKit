// Only the disposable host imports this run's trust root and plugin contracts.
// The release entry points never import this file or use this directory.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { catalogKey } from '../server/plugin-catalog.mjs';
import { copyServerRuntime, root } from './desktop-files.mjs';
import { desktopSources } from './release-integrity.mjs';
import baseline from '../official-plugins.json' with { type: 'json' };

export async function loadDevHost({ catalogFile, publicKey, packagesDir, allPackages }) {
  const staging = path.join(path.dirname(packagesDir), 'host');
  await mkdir(staging);
  for (const dir of ['server', 'shared']) {
    await cp(path.join(root, dir), path.join(staging, dir), {
      recursive: true, filter: file => !/\.(?:check|test)\.mjs$|\.d\.mts$/.test(file),
    });
  }
  await copyServerRuntime(staging);
  await cp(catalogFile, path.join(staging, 'official-plugins.json'));
  const catalogModule = path.join(staging, 'server/plugin-catalog.mjs');
  const source = (await readFile(catalogModule, 'utf8')).replaceAll('\r\n', '\n');
  if (source.split(catalogKey).length !== 2) throw Error('宿主公钥声明已变化，无法创建隔离的联调主程序。');
  await writeFile(catalogModule, source.replace(catalogKey, publicKey));

  // Reserve new desktop panels only in the test registry. Do not grant them
  // network permissions or add them to the host's sharing service definitions.
  const registryModule = path.join(staging, 'shared/workspace-plugins.mjs');
  const extra = [...baseline.plugins, ...allPackages].flatMap(p => (p.contributes.workspaces ?? []).map(id => [id, p.id]));
  const reserved = baseline.plugins.flatMap(p => p.contributes.tools ?? []);
  const registry = await readFile(registryModule, 'utf8') +
    '\nfor (const [id, provider] of ' + JSON.stringify(extra) + ') owners.set(id, provider);\n' +
    'for (const id of ' + JSON.stringify(reserved) + ') pluginToolIds.add(id);\n';
  await writeFile(registryModule, registry);

  const store = path.join(staging, 'server/official-plugins.mjs');
  const withStyles = [];
  for (const p of allPackages.filter(p => p.capability === 'workspace-ui-v1')) {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(await readFile(path.join(packagesDir, p.filename)));
    if (zip.file('ui.css')) withStyles.push(p.id);
  }
  const implementation = (await readFile(store, 'utf8')) +
    '\nfor (const id of ' + JSON.stringify(withStyles) + ') publicFiles[id] = ["ui.js", "ui.css"];\n';
  await writeFile(path.join(staging, 'server/isolated-store.mjs'), implementation);
  await writeFile(store, `export * from './isolated-store.mjs';
import { configureOfficialPlugins as configure } from './isolated-store.mjs';
export function configureOfficialPlugins(directory, options) {
  return configure(directory, { ...options, devPackages: ${JSON.stringify(packagesDir)},
    fetchPackage: async () => { throw Error('插件联调仅使用本次构建的本地包。'); } });
}
`);
  const { createOfficialPluginStore } = await import(pathToFileURL(store));
  const { supportedPluginFor } = await import(pathToFileURL(catalogModule));
  return { createOfficialPluginStore, supportedPluginFor, staging };
}

export function previewEntries(plugins) {
  const known = group => new Set(baseline.plugins.flatMap(p => p.contributes[group] ?? []));
  const tools = known('tools'), panels = known('workspaces');
  return plugins.map(p => ({
    id: p.id, sha256: p.sha256, name: p.name, description: p.description,
    newTools: (p.contributes.tools ?? []).filter(id => !tools.has(id)),
    newWorkspaces: (p.contributes.workspaces ?? []).filter(id => !panels.has(id)),
  }));
}

// Add generic navigation for as-yet unpublished text tools and desktop panels.
// These additions exist only in this Vite invocation, not in dist or the source.
export async function buildDevDesktop({ staging, plugins }) {
  const { build, normalizePath } = await import('vite');
  const entries = previewEntries(plugins);
  const slots = key => entries.flatMap(p => p[key].map(id => ({
    id, name: p[key].length === 1 ? p.name : p.name + ' · ' + id, description: p.description,
  })));
  const tools = slots('newTools'), panels = slots('newWorkspaces');
  const injections = new Map([
    ['src/tool-experience.ts', `
for (const {id, description} of ${JSON.stringify(tools)}) toolExperiences[id] ??= entry('convert', '输入', '处理结果', '运行', description);
`],
    ['src/ui.ts', `
for (const {id} of ${JSON.stringify(tools)}) toolIcons[id] ??= Code2;
for (const {id, description} of ${JSON.stringify(panels)}) workspaceModuleNav[id] ??= { Icon: BookOpen, hint: description };
`],
    ['src/catalog.ts', `
for (const entry of ${JSON.stringify(panels)}) {
  if (workspaceModules.some(m => m.id === entry.id)) continue;
  workspaceModules.push({ ...entry, category: '工作台', badge: '联调', group: 'ops' });
  sharedModuleGroups.find(g => g.id === 'ops').ids.push(entry.id);
}
for (const { id } of ${JSON.stringify(tools)}) {
  if (!categories.some(c => c.ids.includes(id))) categories.find(c => c.key === 'text').ids.push(id);
}
`],
    ['src/tools.ts', `
for (const entry of ${JSON.stringify(tools)}) {
  if (tools.some(tool => tool.id === entry.id)) continue;
  defaultOptions[entry.id] = {};
  tools.push({ ...entry, sample: 'hello', english: entry.id, category: categoryFor(entry.id) });
}
`],
  ]);
  for (const file of desktopSources) await cp(path.join(root, 'electron', file), path.join(staging, file));
  await cp(path.join(root, 'build/icons/128x128.png'), path.join(staging, 'tray-icon.png'));
  await cp(path.join(root, 'package.json'), path.join(staging, 'package.json'));
  const relative = id => normalizePath(path.relative(root, id));
  await build({
    root, logLevel: 'error', build: { outDir: path.join(staging, 'dist'), emptyOutDir: false },
    plugins: [{
      name: 'devkit-isolated-plugins', enforce: 'pre',
      load(id) {
        const name = relative(id);
        if (name === 'official-plugins.json' || name === 'shared/workspace-plugins.mjs')
          return readFile(path.join(staging, name), 'utf8');
      },
      transform(code, id) {
        const suffix = injections.get(relative(id));
        if (suffix) return code + suffix;
      },
    }],
  });
  return entries;
}
