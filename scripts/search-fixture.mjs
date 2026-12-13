import { autoCheckReason } from './dev-plugins.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

export async function searchSource() {
  const explicit = process.env.DEVKIT_PLUGINS_REPO;
  const repo = path.resolve(explicit || fileURLToPath(new URL('../../DevKit-Plugins/', import.meta.url)));
  const reason = await autoCheckReason(repo, explicit);
  if (reason && explicit) throw Error(reason);
  if (reason) return;
  return repo;
}

export async function searchFixture(bindings, install) {
  const repo=await searchSource();
  if (!repo) return;
  if (install) {
    const { descriptors } = await import(pathToFileURL(path.join(repo, 'scripts/descriptors.mjs')).href);
    const plugins = await descriptors();
    install(plugins.flatMap(p=>(p.desktop??[]).map(e=>({...e,name:e.name||p.name,description:e.description||p.description,provider:p.id,declared:true}))));
  }
  const { buildClient } = await import(pathToFileURL(path.join(repo, 'scripts/build-client.mjs')).href);
  const source = await buildClient('task-search');
  const client = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  return client.register(bindings);
}
