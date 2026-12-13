import { generateKeyPairSync, sign } from 'node:crypto';
import { pluginBase } from '../server/plugin-catalog.mjs';
const keys = generateKeyPairSync('ed25519');
export const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' });
export function signedCatalog(...items) {
  const plugins = items.map(item => ({ description:'test', apiVersion:1, url:pluginBase + item.filename, ...item }));
  const data = { schema:plugins.some(p=>p.format===2) ? 2 : 1, plugins };
  return JSON.stringify({ ...data, signature:sign(null,Buffer.from(JSON.stringify(data)),keys.privateKey).toString('base64') });
}
