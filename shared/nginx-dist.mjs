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

// Nginx serves these exact suffixes. Never recursively unwrap an archive.
export function distBase(name) {
  return name.endsWith('.gz') || name.endsWith('.br') ? name.slice(0, -3) : name;
}

// A suggestion for the deployment preview, not a substitute for distPath.
export function isDistConfig(name) {
  const base = distBase(name);
  if (/(?:^|\/)configs?\//i.test(base)) return true;
  const file = base.slice(base.lastIndexOf('/') + 1);
  return /\.(?:[cm]?js|json)$/i.test(file) &&
    /(?:config(?:s)?|(?:^|[._-])(?:env|settings))(?:[._-]|$)/i.test(file);
}

export function distPath(value, resource = true) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 1024 ||
    /[\ud800-\udfff]/u.test(value) ||
    /[:\\*?"<>|%\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
  )
    throw Error('部署包包含无效路径。');
  const parts = value.normalize('NFC').split('/');
  if (
    parts.length > distLimits.depth ||
    parts.some(
      (part) =>
        !part ||
        part.length > 255 ||
        /^[. ]|[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(part),
    )
  )
    throw Error('拒绝绝对路径、隐藏文件或越界路径：' + value);
  if (resource) {
    const file = distBase(parts.at(-1));
    if (
      parts.some((part) => /^(uploads?|data|storage|logs?|conf|secrets?|backups?|certs?|private|credentials?|keys?)$/i.test(part)) ||
      /^(?:appsettings|secrets?|credentials?|passwords?|private[-_]?key)(?:[._-]|$)/i.test(file) ||
      (/^(?:runtime[-.]?config|env|config|settings)(?:[.-]|$)/i.test(file) && !/\.(?:[cm]?js|json)$/i.test(file)) ||
      !/\.(?:html?|js|mjs|cjs|css|json|webmanifest|ico|svg|png|gif|webp|avif|jpe?g|bmp|woff2?|ttf|otf|eot|wasm|txt|xml|mp[34]|ogg|webm|wav|pdf|map)$/i.test(file)
    )
      throw Error('不能覆盖保留目录、敏感配置或非静态资源：' + value);
  }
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
