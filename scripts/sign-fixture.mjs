import { generateKeyPairSync, sign } from 'node:crypto';
import { pluginBase } from '../server/plugin-catalog.mjs';
const keys = generateKeyPairSync('ed25519');
export const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' });
function signFixture(schema, items) {
  const plugins = items.map(item => ({ description:'test', apiVersion:1, url:pluginBase + item.filename, ...item }));
  const data = { schema, plugins };
  return JSON.stringify({ ...data, signature:sign(null,Buffer.from(JSON.stringify(data)),keys.privateKey).toString('base64') });
}
export const signedCatalog = (...items) => signFixture(2,items);
// Only for inventory and rejection tests. Never upgrade a legacy archive by relabeling it.
export function historicalCatalog(...items) {
  return signFixture(1,items.map(({format,publisher,logicalId,taxonomyVersion,domains,outcome,primaryEntry,assets,...item}) =>
    ({...item,category:'example'})));
}
