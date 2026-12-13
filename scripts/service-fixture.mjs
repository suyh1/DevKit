// Only integration tests load the trusted local plugin source. Application and
// packaging entry points never import this helper.
import test, { after } from 'node:test';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { autoCheckReason, buildPlugins } from './dev-plugins.mjs';
import { serviceBindings, servePluginRequest } from '../server/plugin-services.mjs';
import { officialPlugins } from '../server/official-plugins.mjs';
import { createOpsHub as createNetworkHub } from '../server/ops-hub.mjs';

const explicit = process.env.DEVKIT_PLUGINS_REPO;
const repo = path.resolve(explicit || fileURLToPath(new URL('../../DevKit-Plugins/', import.meta.url)));
const reason = await autoCheckReason(repo, explicit);
if (reason && explicit) throw Error(reason);
export const serviceTest = reason ? (name, ...args) => test.skip(name + ' · ' + reason, ...args) : test;
const modules = new Map();
let folder;
export async function fixture(id) {
  if (reason) return {};
  if (modules.has(id)) return modules.get(id);
  const { buildService } = await import(pathToFileURL(path.join(repo, 'scripts/build-service.mjs')).href);
  if (!folder) {
    folder = await mkdtemp(path.join(tmpdir(), 'devkit-service-test-'));
    after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));
  }
  const file = path.join(folder, id + '.mjs');
  await writeFile(file, (await buildService(id)).source);
  const mod = await import(pathToFileURL(file).href);
  const api = mod.register({ ...serviceBindings(), get officialPlugins() { return officialPlugins; } });
  modules.set(id, api);
  return api;
}

import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
export const fixtureSharing = reason ? {} : createPluginRegistry(
  await (await import(pathToFileURL(path.join(repo,'scripts/descriptors.mjs')))).descriptors()
).sharing;

export function guestFixtures(entries) {
  return {
    declarations: () => fixtureSharing,
    supports: section => Object.hasOwn(entries, section),
    async guest(ctx) {
      const [id, manager] = entries[ctx.section];
      return servePluginRequest(await fixture(id), manager, ctx);
    },
  };
}

export async function createOpsHub(directory, options) {
  const instances = new Map([['net-diag', await createNetworkHub(directory, options)]]);
  for (const id of ['env-vault', 'runbooks', 'audit-release'])
    instances.set(id, await (await fixture(id)).createOpsHub(directory));
  return {
    request: (name, ...args) => instances.get(name).request(name, ...args),
    close: () => Promise.all([...instances.values()].map(m => m.close())),
  };
}

export async function stageServiceTests(directory, catalogFile, ids) {
  const { catalogKey } = await import('../server/plugin-catalog.mjs');
  const { signedCatalog, publicKey } = await import('./plugin-fixture.mjs');
  const build = path.join(directory, 'fixtures');
  await buildPlugins(repo, build, ids);
  const { plugins } = JSON.parse(await readFile(path.join(build, 'dev-plugins.json')));
  const baseline = JSON.parse(await readFile(catalogFile));
  // Keep the baseline and offline v2 package proofs separate, as in a real import.
  // Only change the isolated test copy. Production never reads a key from the environment.
  const verifier = path.join(directory, 'server/plugin-catalog.mjs');
  const source = (await readFile(verifier, 'utf8')).replaceAll('\r\n', '\n');
  await writeFile(verifier, source.replace(catalogKey, publicKey));
  await writeFile(catalogFile, signedCatalog(...baseline.plugins));
  await writeFile(path.join(build,'official-plugins.json'),signedCatalog(...plugins));
  return { publicKey, packages: Object.fromEntries(plugins.map(pkg => [pkg.id, path.join(build, pkg.filename)])) };
}
export const localServices = !reason;

export async function mockFixture(directory, plugins) {
  const api = await fixture('mock-data');
  const mock = await api.open({ directory, section: 'mock', plugins });
  return {
    request: (_section, ...args) => mock.request(...args),
    serveMock: (...args) => mock.serve(...args),
    close: () => mock.close(),
    mock,
  };
}

export async function displayFixture(t, lan) {
  const driver = await (await fixture('remote-desktop')).open({ managers: { lan: () => lan } });
  const runtime = {
    protocol: (_name, method, ...args) => driver[method](...args),
    signalProtocol: event => driver[event](),
    release: token => driver.release(token),
    supports: () => false,
  };
  lan.bindProtocolServices(runtime);
  t.after(() => driver.close());
  return runtime;
}
