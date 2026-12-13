// Only the disposable host imports this run's trust root and plugin contracts.
// The release entry points never import this file or use this directory.
import { cp, mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { copyServerRuntime, root } from './desktop-files.mjs';
import { desktopSources } from './release-integrity.mjs';
import baseline from '../official-plugins.json' with { type: 'json' };

export async function loadDevHost({ catalogFile, publicKey, packagesDir }) {
  const staging = path.join(path.dirname(packagesDir), 'host');
  await mkdir(staging);
  for (const dir of ['server', 'shared']) {
    await cp(path.join(root, dir), path.join(staging, dir), {
      recursive: true, filter: file => !/\.(?:check|test)\.mjs$|\.d\.mts$/.test(file),
    });
  }
  await copyServerRuntime(staging);
  // The shipped contract baseline and all registration code remain unchanged.
  // Only the store's catalog source and verification key are session-specific.
  await cp(path.join(root, 'official-plugins.json'), path.join(staging, 'official-plugins.json'));
  const catalogModule = path.join(staging, 'server/plugin-catalog.mjs');
  const store = path.join(staging, 'server/official-plugins.mjs');
  await rename(store, path.join(staging, 'server/isolated-store.mjs'));
  await writeFile(store, `export * from './isolated-store.mjs';
import { configureOfficialPlugins as configure } from './isolated-store.mjs';
export function configureOfficialPlugins(directory, options) {
  return configure(directory, { ...options, catalogFile: ${JSON.stringify(catalogFile)}, publicKey: ${JSON.stringify(publicKey)}, devPackages: ${JSON.stringify(packagesDir)},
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

export async function buildDevDesktop({ staging, plugins }) {
  const { build } = await import('vite');
  const entries = previewEntries(plugins);
  for (const file of desktopSources) await cp(path.join(root, 'electron', file), path.join(staging, file));
  await cp(path.join(root, 'build/icons/128x128.png'), path.join(staging, 'tray-icon.png'));
  await cp(path.join(root, 'package.json'), path.join(staging, 'package.json'));
  await build({ root, logLevel: 'error', build: { outDir: path.join(staging, 'dist'), emptyOutDir: false } });
  return entries;
}
