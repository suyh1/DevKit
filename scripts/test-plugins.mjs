// Sign only trusted local V3 builds for this test process. A disposable store
// receives its own proof. Never write test keys to a production path.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { supportedPlugin, validateCatalog } from '../server/plugin-catalog.mjs';
import { publicKey, signedCatalog, onlineFixture } from './sign-fixture.mjs';

export const packagesDir = path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(import.meta.dirname,'../../DevKit-Plugins'), 'dist');
const candidate = JSON.parse(await readFile(path.join(packagesDir,'catalog-candidate.json')));
if (candidate.schema !== 3 || candidate.type !== 'candidate' || Object.hasOwn(candidate, 'signature'))
  throw Error('Build V3 development packages first with npm run build in DevKit-Plugins.');
export const signed = signedCatalog(...candidate.plugins);
export const catalog = validateCatalog(JSON.parse(signed),publicKey);
export async function fixtureOptions(folder) {
  const catalogFile = path.join(folder,'fixture-' + randomUUID() + '.json');
  await writeFile(catalogFile,signed,{flag:'wx',mode:0o600});
  await writeFile(catalogFile+'.snapshot',JSON.stringify(onlineFixture(catalog).snapshot),{flag:'wx',mode:0o600});
  return {catalogFile,publicKey};
}
export async function testPackage(id) {
  const plugin = catalog.find(p => p.id === id);
  if (!plugin) throw new Error('No integration fixture for ' + id);
  const file = path.join(packagesDir, plugin.filename);
  const bytes = await readFile(file);
  if (bytes.length !== plugin.size || createHash('sha256').update(bytes).digest('hex') !== plugin.sha256)
    throw new Error('Unexpected fixture checksum for ' + id);
  return file;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const ids = process.argv.slice(2);
  const target=process.platform+'-'+process.arch;
  for (const item of catalog) {
    if (ids.length ? ids.includes(item.id) : supportedPlugin(item) && (item.kind!=='runtime' || item.platforms.includes(target)))
      console.log(await testPackage(item.id));
  }
}
export { onlineFixture } from './sign-fixture.mjs';
