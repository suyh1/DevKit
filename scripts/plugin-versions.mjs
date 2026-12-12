// Bump only the plugins whose package contents change. After an SSH bump,
// run node scripts/official-plugins.mjs --refresh-ssh-pins.
const sshVersion = '1.0.0';
export const pluginVersions = {
  'ssh-node-win32-x64': sshVersion,
  'ssh-node-linux-x64': sshVersion,
  'ssh-node-linux-arm64': sshVersion,
  mermaid: '1.0.0',
  'project-todos': '1.0.0',
};

export const pluginReleaseUrl = 'https://github.com/suyh1/DevKit/releases/download/official-plugins/';

export function pluginFilename(id, version = pluginVersions[id]) {
  if (!Object.hasOwn(pluginVersions, id) || !/^[1-9]\d*\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    throw new Error('Invalid official plugin name or version: ' + id + ' ' + version);
  return `${id}-${version}.devkit-plugin`;
}

export function validatePluginCatalog({ plugins }) {
  const remaining = new Set(Object.keys(pluginVersions));
  for (const item of plugins) {
    if (!remaining.delete(item.id) || item.version !== pluginVersions[item.id] ||
        item.filename !== pluginFilename(item.id) || item.url !== pluginReleaseUrl + item.filename ||
        !/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.size) || item.size <= 0)
      throw new Error('Invalid official plugin: ' + item.id);
  }
  if (remaining.size) throw new Error('Incomplete official plugin catalog');
}

export function pendingPluginUploads(plugins, assets) {
  return plugins.filter(item => {
    const existing = assets.find(asset => asset.name === item.filename);
    if (!existing) return true;
    if (existing.size !== item.size || existing.digest !== 'sha256:' + item.sha256)
      throw new Error(`${item.filename} is already published with different contents. Bump its version in scripts/plugin-versions.mjs.`);
    return false;
  });
}
