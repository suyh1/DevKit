// Run with node scripts/evaluate-task-search.mjs (--verbose for every result).
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { buildPlugins } from './dev-plugins.mjs';
import { prepareDevPlugins } from './dev-plugin-fixture.mjs';
import { createServer } from 'vite';

const root = resolve(import.meta.dirname, '..');
const core = process.argv.includes('--core');
const server = await createServer({ root, configFile: false, appType: 'custom',
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });

try {
  const { searchFixture, searchSource } = await import('./search-fixture.mjs');
  const { searchBindings } = await server.ssrLoadModule('/src/search-bindings.ts');
  const { syncDesktopEntries } = await server.ssrLoadModule('/src/desktop-entries.ts');
  const client = await searchFixture(searchBindings, entries=>syncDesktopEntries(entries,{
    tools:Object.fromEntries(entries.filter(e=>e.group==='tools').map(e=>[e.id,e.provider])),
    workspaces:Object.fromEntries(entries.filter(e=>e.group==='workspaces').map(e=>[e.id,e.provider])),features:{},protocols:{},
  }));
  if (core && !client) {
    const { detectTools } = await server.ssrLoadModule('/src/detection.ts');
    const { tools } = await server.ssrLoadModule('/src/tools.ts');
    for (const entry of tools) if (!detectTools(entry.name).some(item => item.id === entry.id))
      throw Error('缺少按名称打开工具的入口 ' + entry.id);
    if (detectTools('git status').length) throw Error('未安装智能搜索时不应解析命令');
    console.log('Verified literal catalog lookup without installed search rules.');
  } else {
  if (!client) throw Error('评估智能搜索需要已安装依赖的 DevKit-Plugins 源码。');
  const repo = await searchSource();
  const {cases,optionalQueries,ids,checkWorker}=await import(pathToFileURL(join(repo,'plugins/task-search/evaluation.mjs')));
  (await server.ssrLoadModule('/src/task-discovery.ts')).setSearchProvider(client);
  const [{ taskActions, findTaskAction, isTaskQuery, normalizeActionQuery }, { requestedText }, { inspectContent }] = await Promise.all([
    server.ssrLoadModule('/src/task-discovery.ts'), server.ssrLoadModule('/src/task-language.ts'),
    server.ssrLoadModule('/src/detection.ts'),
  ]);
  const phrases = taskActions.map(action => [action.title, ...action.examples]);
  const indexed = new Set(phrases.flat().map(normalizeActionQuery));
  const queries = cases.filter(([query]) => inspectContent(query).plainText && isTaskQuery(query))
    .map(([query]) => requestedText(normalizeActionQuery(query)));
  let batch = [];
  if (!core) {
    const folder = await mkdtemp(join(tmpdir(), 'devkit-evaluation-'));
    try {
      const buildDir=join(folder,'build');
      await buildPlugins(repo,buildDir,ids);
      const {directory,catalogFile,publicKey,packagesDir}=await prepareDevPlugins({buildDir,sessionDir:folder,ids});
      const file = join(folder, 'scores.json');
      await writeFile(file, JSON.stringify({ queries, phrases }));
      execFileSync(process.execPath, [fileURLToPath(checkWorker), file], { stdio:'inherit', windowsHide:true,
        env:{...process.env,DEVKIT_TEST_HOST:root,DEVKIT_SEARCH_FIXTURE:JSON.stringify({directory,catalogFile,publicKey,packagesDir})} });
      batch = JSON.parse(await readFile(file, 'utf8'));
      if (batch.length !== queries.length || batch.some(row => row.length !== phrases.length)) throw new Error('Incomplete plugin results');
    } finally { await rm(folder, { recursive: true, force: true }); }
  }
  const outcomes = { correct: 0, missed: 0, wrongTarget: 0, abstained: 0, falsePositive: 0 };
  let modelCalls = 0, optional = 0;
  let semanticHits = 0;
  for (const [query, target, parameter] of cases) {
    if (indexed.has(normalizeActionQuery(query))) throw new Error('Evaluation query also appears in the index: ' + query);
    const { suggestions, plainText } = inspectContent(query);
    let first = suggestions[0];
    let nearest;
    const infer = plainText && isTaskQuery(query);
    if (infer && core) {
      first = findTaskAction(query);
      if (!first && optionalQueries.has(query)) { optional++; continue; }
    } else if (infer) {
      const scores = batch[modelCalls++];
      if (process.argv.includes('--verbose')) {
        nearest = taskActions.map((action, i) => [action.title, Number(scores[i].toFixed(3))])
          .sort((a, b) => b[1] - a[1]).slice(0, 2);
      }
      first = findTaskAction(query, scores);
    }
    const actualParam = first?.resourceId ?? first?.options?.view ?? first?.options?.mode ?? first?.options?.delimiter;
    let outcome;
    if (target === null) outcome = first ? 'falsePositive' : 'abstained';
    else if (!first) outcome = 'missed';
    else if (first.id !== target || (parameter !== undefined && parameter !== actualParam)) outcome = 'wrongTarget';
    else outcome = 'correct';
    outcomes[outcome]++;
    if (!core && infer && outcome === 'correct') semanticHits++;
    if (outcome === 'missed' || outcome === 'wrongTarget' || outcome === 'falsePositive' || process.argv.includes('--verbose')) {
      console.log(JSON.stringify({ query, target, parameter, actual: first?.id ?? null, actualParam, infer: !!infer, nearest, outcome }));
    }
  }
  console.log(JSON.stringify({ cases: cases.length, ...outcomes, semanticHits, modelCalls, optional,
    runtime: process.version, platform: process.platform, arch: process.arch }));
  const supported = cases.filter(([, target]) => target !== null).length;
  if (outcomes.correct + optional !== supported || outcomes.falsePositive || (!core && !semanticHits)) {
    console.error(`Expected all ${supported} supported tasks and parameters to match, zero false positives and at least one match recovered by the model.`);
    process.exitCode = 1;
  }
  }
} finally {
  await server.close();
}
