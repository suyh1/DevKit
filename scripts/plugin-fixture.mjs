import catalog from '../test/fixtures/v1-signed.json' with { type: 'json' };
export {publicKey, signedCatalog} from './sign-fixture.mjs';
// Fixture archives and their signatures exercise the same extension contracts as the host.
export function pluginManifest(id, version, overrides = {}) {
  const { filename, sha256, size, url, ...manifest } = catalog.plugins.find(plugin => plugin.id === id);
  return { ...manifest, version, description: 'test', ...overrides };
}
