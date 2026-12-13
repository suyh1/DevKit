import { generateKeyPairSync, sign } from 'node:crypto';
import catalog from '../official-plugins.json' with { type: 'json' };
import { pluginBase } from '../server/plugin-catalog.mjs';

const keys = generateKeyPairSync('ed25519');
export const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' });
// Fixture archives and their signatures exercise the same extension contracts as the host.
export function pluginManifest(id, version, overrides = {}) {
  const { filename, sha256, size, url, ...manifest } = catalog.plugins.find(plugin => plugin.id === id);
  return { ...manifest, version, description: 'test', ...overrides };
}

export function signedCatalog(...items) {
  const plugins = items.map(item => ({ description: 'test', apiVersion: 1, url: pluginBase + item.filename, ...item }));
  const data = { schema: plugins.some(p=>p.format === 2) ? 2 : 1, plugins };
  return JSON.stringify({ ...data, signature: sign(null, Buffer.from(JSON.stringify(data)), keys.privateKey).toString('base64') });
}
