// Relative names are untrusted at BOTH ends, including after removal of a ZIP wrapper.
export const distLimits = {
  entries: 20_000,
  input: 512 * 1024 ** 2,
  expanded: 1024 ** 3,
  single: 128 * 1024 ** 2,
  chunk: 1024 ** 2,
  depth: 32,
  ratio: 100,
};

export const distLockDirectory = '.devkit-deploy-lock';

// Apply only filesystem/containment checks. A filename never determines
// whether a site's files may be deployed, including dotfiles and binary data.
function invalidPart(part) {
  return !part || part.length > 255 || /[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(part) ||
    /^(?:%2e|\.){1,2}$/i.test(part);
}

// Only one layer can be a precompressed Nginx representation. A derived
// name must itself be a valid file path before it can be probed on disk.
const compressed = name => name.endsWith('.gz') || name.endsWith('.br');
export function distBase(name) {
  if (!compressed(name)) return name;
  const base = name.slice(0, -3);
  if (compressed(base) || invalidPart(base.slice(base.lastIndexOf('/') + 1)) ||
      base.toLowerCase() === distLockDirectory) return name;
  return base;
}

// A suggestion for the deployment preview, not a substitute for distPath.
export function isDistConfig(name) {
  const base = distBase(name);
  if (/(?:^|\/)configs?\//i.test(base)) return true;
  const file = base.slice(base.lastIndexOf('/') + 1);
  return /\.(?:[cm]?js|json)$/i.test(file) &&
    /(?:config(?:s)?|(?:^|[._-])(?:env|settings))(?:[._-]|$)/i.test(file);
}

export function distPath(value) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 1024 ||
    /[\ud800-\udfff]/u.test(value) ||
    /[:\\*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
  )
    throw Error('部署包包含无效路径。');
  const parts = value.normalize('NFC').split('/');
  if (parts.length > distLimits.depth || parts.some(invalidPart))
    throw Error('拒绝绝对路径、越界路径或无效的文件路径：' + value);
  if (parts[0].toLowerCase() === distLockDirectory)
    throw Error('部署路径与 DevKit 站点锁冲突：' + value);
  return parts.join('/');
}

export function validateDistFiles(files) {
  if (!Array.isArray(files) || !files.length || files.length > distLimits.entries)
    throw Error('部署包文件数应在 1 至 20,000 之间。');
  const names = new Set(),
    groups = new Map(),
    directories = new Set();
  let total = 0;
  for (const item of files) {
    const name = distPath(item?.name);
    if (
      name !== item.name ||
      !Number.isSafeInteger(item.size) ||
      item.size < 0 ||
      item.size > distLimits.single ||
      (total += item.size) > distLimits.expanded
    )
      throw Error('请检查部署包的路径和文件大小。');
    const key = name.toLowerCase();
    if (names.has(key) || directories.has(key)) throw Error('部署包有同名文件或目录：' + name);
    // Distinct names such as App.js and app.js.gz may identify one resource
    // on a case-insensitive volume. Never let their deployment choices split.
    const base = distBase(name), groupKey = base.toLowerCase(), first = groups.get(groupKey);
    if (first && distBase(first) !== base)
      throw Error('同一资源的路径大小写不一致，请统一后重新选择：' + first + '、' + name);
    if (!first) groups.set(groupKey, name);
    names.add(key);
    let pos = key.indexOf('/');
    while (pos >= 0) {
      const parent = key.slice(0, pos);
      if (names.has(parent)) throw Error('部署包文件与目录重名：' + name);
      directories.add(parent);
      pos = key.indexOf('/', pos + 1);
    }
  }
  if (!files.some((item) => item.name === 'index.html' && item.size))
    throw Error('选定目录需要非空的 index.html 首页。');
  return total;
}
