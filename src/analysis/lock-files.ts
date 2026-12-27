type LockNode = { link?: boolean; resolved?: string; version?: string; dependencies?: Record<string, LockNode> };
function parseLock(input: string, entry?: (path: string, node: LockNode) => void) {
  const lock = JSON.parse(input),
    map = new Map<string, string>();
  if (lock.packages) {
    for (const [name, node] of Object.entries(lock.packages as Record<string, LockNode>)) {
      if (name) entry?.(name, node);
      if (name)
        map.set(name, node.link ? '本地链接 → ' + (node.resolved ?? '未指定目标') : (node.version ?? '未指定版本'));
    }
  } else if (lock.dependencies) {
    const walk = (deps: Record<string, LockNode>, base: string) => {
      for (const [name, node] of Object.entries(deps)) {
        const path = base + 'node_modules/' + name;
        entry?.(path, node);
        map.set(path, node.version ?? '');
        if (node.dependencies) walk(node.dependencies, path + '/');
      }
    };
    walk(lock.dependencies, '');
  } else if (lock.lockfileVersion !== 1) throw Error('无法识别 package-lock.json');
  return { map, field: lock.packages ? 'packages' : 'dependencies', format: String(lock.lockfileVersion ?? '未指定') };
}

export function packages(input: string) {
  return parseLock(input).map;
}
export function lockSnapshot(input: string) {
  if (!input.trim()) return;
  try {
    const nodes = new Map<string, LockNode>();
    const data = parseLock(input, (path, node) => nodes.set(path, node));
    return { ...data, nodes };
  } catch {
    return;
  }
}
export const rootPath = (path: string) => /^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(path);
const nameFor = (path: string) => path.split('node_modules/').at(-1)!;
export type Position = { path: string; before: string; after: string; status: string };
export type Dependency = { name: string; rows: Position[]; before: number; after: number; versions: Set<string> };
type Snapshot = ReturnType<typeof lockSnapshot>;
export function dependencyGroups(rows: string[][], before: Snapshot, after: Snapshot, rootOnly: boolean) {
  const groups = new Map<string, Dependency>();
  for (const [status, path, left, right] of rows) {
    if (rootOnly && (!rootPath(path) || status === '多版本并存')) continue;
    const name = nameFor(path);
    const group =
      groups.get(name) ?? ({ name, rows: [], before: 0, after: 0, versions: new Set<string>() } as Dependency);
    group.rows.push({ path, before: left, after: right, status });
    groups.set(name, group);
  }
  for (const [side, snapshot] of [
    ['before', before],
    ['after', after],
  ] as const) {
    if (!snapshot) continue;
    for (const [path, version] of snapshot.map) {
      const group = groups.get(nameFor(path));
      if (!group || (rootOnly && !rootPath(path))) continue;
      group[side]++;
      if (side === 'after') group.versions.add(String(version));
    }
  }
  return [...groups.values()];
}

export function packageExcerpt(snapshot: Snapshot, items: Position[], selected: string) {
  const lines = ['{'];
  const matches = new Set<number>();
  if (snapshot) {
    for (const row of items) {
      const node = snapshot.nodes.get(row.path);
      if (!node) continue;
      const fields = node.link ? { link: true, resolved: node.resolved } : { version: node.version };
      if (lines.length > 1) lines[lines.length - 1] += ',';
      lines.push('  ' + JSON.stringify(row.path) + ': ' + JSON.stringify(fields));
      if (row.path === selected) matches.add(lines.length);
    }
  }
  return { value: lines.concat('}').join('\n'), matches };
}
