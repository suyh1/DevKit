import { diffLines } from 'diff';
import type { NginxDocument } from './nginx-api';

export const basename = (file: string) => file.split(/[\\/]/).at(-1) || file;
export const dirname = (file: string) => file.replace(/[\\/][^\\/]*$/, '');

export function nginxLocation(output: string, configFiles: Pick<NginxDocument, 'path'>[]) {
  const text = output.replaceAll('\\', '/');
  for (const { path } of configFiles) {
    const token = path.replaceAll('\\', '/');
    let index = text.indexOf(token);
    while (index >= 0) {
      const line = Number(/^(?::|\s+第\s*)(\d+)/.exec(text.slice(index + token.length))?.[1]);
      if (line && Number.isSafeInteger(line)) return { path, line };
      index = text.indexOf(token, index + token.length);
    }
  }
}

export function nginxDelta(before: string, after: string) {
  if (before === after) return 0;
  if (before.length > 500_000 || after.length > 500_000) return null;
  const changes = diffLines(before, after, { timeout: 80, maxEditLength: 3000 });
  if (!changes) return null;
  let rows = 0,
    added = 0,
    removed = 0;
  for (const item of changes) {
    if (item.added) added += item.count;
    else if (item.removed) removed += item.count;
    else {
      rows += Math.max(added, removed);
      added = removed = 0;
    }
  }
  return rows + Math.max(added, removed);
}

export function nginxLineCount(text: string) {
  let count = 1;
  for (let i = text.indexOf('\n'); i !== -1 && count < 100; i = text.indexOf('\n', i + 1)) count++;
  return count;
}

export function groupedPaths(paths: string) {
  const groups = new Map<string, string[]>();
  for (const path of new Set(
    paths
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean),
  )) {
    const directory = dirname(path);
    if (!groups.has(directory)) groups.set(directory, []);
    groups.get(directory)!.push(basename(path));
  }
  return groups;
}
