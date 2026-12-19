import './path-summary.css';

const parts = (value: string) => value.split(/[\\/]+/).filter(Boolean);

/** Count shared suffixes once, even when several hosts use the same layout. */
export function indexPathSuffixes(paths: string[], fileNames = false) {
  type Branch = { count: number; children: Map<string, Branch> };
  const counts: Branch = { count: 0, children: new Map() };
  const pathsByName = new Map<string, string[]>();
  for (const path of new Set(paths)) {
    const reversed = parts(path).reverse();
    pathsByName.set(path, reversed);
    let branch = counts;
    for (const part of reversed) {
      let child = branch.children.get(part);
      if (!child) branch.children.set(part, child = { count: 0, children: new Map() });
      child.count++;
      branch = child;
    }
  }
  const labels = new Map<string, string>();
  for (const [path, reversed] of pathsByName) {
    const separator = path.includes('\\') ? '\\' : '/';
    let branch = counts, count = 0;
    for (const part of reversed) {
      branch = branch.children.get(part)!;
      count++;
      if (branch.count === 1 && (fileNames || count >= 2)) break;
    }
    labels.set(path, fileNames && count === 1 ? reversed[0] : count === reversed.length
      ? path : '…' + separator + reversed.slice(0, count).reverse().join(separator));
  }
  return labels;
}

/** Keep the file and its nearest parent, adding ancestors for otherwise identical labels. */
export function pathSuffix(path: string, others: string[] = []) {
  const segments = parts(path);
  const peers = others.filter(value => value !== path).map(parts);
  const separator = path.includes('\\') ? '\\' : '/';
  let count = Math.min(2, segments.length);
  while (count < segments.length && peers.some(peer => peer.slice(-count).join('/') === segments.slice(-count).join('/'))) count++;
  return count === segments.length ? path : '…' + separator + segments.slice(-count).join(separator);
}

export default function PathSummary({ path, label, others }: { path: string; label: string; others?: string[] }) {
  return <details className="path-summary">
    <summary title={path}><span>{label} · {pathSuffix(path, others)}</span></summary>
    <code className="disclosure-scroll">{path}</code>
  </details>;
}
