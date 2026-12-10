type LocalGrant = { path?: string; hostId?: string; platform: string };

/** Find the most specific local authorization for a path supplied by the overview. */
export function findArchiveFolder<T extends LocalGrant>(roots: T[], path: string) {
  let match: { root: T; folder: string[] } | undefined;
  for (const root of roots) {
    if (root.hostId || !root.path) continue;
    const windows = root.platform === 'win32';
    const normalize = (value: string) => (windows ? value.replaceAll('\\', '/') : value).replace(/\/+$/, '');
    const base = normalize(root.path),
      target = normalize(path);
    const prefix = windows ? base.toLowerCase() : base;
    const candidate = windows ? target.toLowerCase() : target;
    if (candidate !== prefix && !candidate.startsWith(prefix + '/')) continue;
    const folder = target
      .slice(base.length)
      .split('/')
      .filter((part) => part && part !== '.');
    if (folder.includes('..')) continue;
    if (!match || folder.length < match.folder.length) match = { root, folder };
  }
  return match;
}
