import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';

// Same per-file gzip accounting as the UI audit at 9585588. CSS, fonts
// and maps are intentionally outside these JavaScript transfer budgets.
const directory = resolve(process.argv[2] || 'dist');
const manifest = JSON.parse(readFileSync(resolve(directory, '.vite/manifest.json')));
const size = key => gzipSync(readFileSync(resolve(directory, manifest[key].file)), { level: 9 }).length;
function graph(key, visited = new Set()) {
  if (visited.has(key)) return visited;
  visited.add(key);
  for (const dep of manifest[key].imports || []) graph(dep, visited);
  return visited;
}

const entries = [
  ['index.html', 402741, 5120],
  ['portal.html', 262863, 3072],
  ['transfer.html', 220979, 1024],
  ['desktop-message.html', 93782, 0],
];
const effects = [
  ['build/ui-sources/SpotlightCard.tsx', 5120],
  ['src/DetailMotion.tsx', 81920],
  ['node_modules/border-beam/dist/index.es.js', 15360],
];
const rows = [];
function measure(name, deps, base, allowance) {
  const bytes = [...deps].reduce((sum, key) => sum + size(key), 0);
  rows.push({ name, bytes, increase: bytes - base, allowance });
}
for (const [key, baseline, allowance] of entries) {
  const deps = graph(key);
  for (const [module] of effects) assert(!deps.has(module), key + ' eagerly loads ' + module);
  measure(key, deps, baseline, allowance);
}
const shell = graph('index.html');
for (const [module, limit] of effects) {
  assert(manifest[module]?.isDynamicEntry, 'missing dynamic module ' + module);
  measure(module, [...graph(module)].filter(dep => !shell.has(dep)), 0, limit);
}
console.table(rows);
for (const { name, increase, allowance } of rows) assert(increase <= allowance, name + ' exceeded JS budget');
