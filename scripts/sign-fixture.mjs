import { generateKeyPairSync } from 'node:crypto';
import { pluginBase } from '../server/plugin-catalog.mjs';
import { buildSnapshot, snapshotFiles, sealCatalog } from '../shared/plugin-catalog-v3.mjs';
const keys = generateKeyPairSync('ed25519');
export const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' });
const fixture = items => items.map(item => ({
  description:'test', apiVersion:1, url:pluginBase + item.filename, ...item,
}));
export const signedCatalog = (...items) => JSON.stringify(sealCatalog(fixture(items),keys.privateKey));
export function onlineFixture(items, sequence=1, previous=null) {
  const snapshot = buildSnapshot(fixture(items),keys.privateKey,sequence,previous);
  return {snapshot,files:snapshotFiles(snapshot)};
}
