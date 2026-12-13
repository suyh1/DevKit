// Optional integration fixtures. Desktop and server builds never fetch plugin code.
import { readFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { supportedPlugin, validateCatalog, fetchBytes } from '../server/plugin-catalog.mjs';
import integrationCatalog from './integration-catalog.cjs';
import { atomicFile } from '../server/atomic-file.mjs';

const directory = fileURLToPath(new URL('../artifacts/test-plugins/', import.meta.url));
export const catalog = validateCatalog(JSON.parse(await readFile(integrationCatalog)));
export async function testPackage(id) {
  const plugin = catalog.find(p => p.id === id);
  if (!plugin) throw new Error('No integration fixture for ' + id);
  const file = path.join(directory, plugin.filename);
  const valid = bytes => bytes.length === plugin.size && createHash('sha256').update(bytes).digest('hex') === plugin.sha256;
  if (await readFile(file).then(valid, () => false)) return file;
  const bytes = await fetchBytes(fetch, plugin.url, plugin.size, 180000);
  if (!valid(bytes)) throw new Error('Unexpected fixture checksum for ' + id);
  await mkdir(directory, { recursive: true });
  await atomicFile(file, bytes);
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
