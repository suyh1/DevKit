// Rebuild with `node scripts/update-task-vectors.mjs` after editing task titles or examples.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pipeline, env } from '@huggingface/transformers';
import { createServer } from 'vite';

const root = resolve(import.meta.dirname, '..');
const assets = resolve(root, 'public/task-search');
const target = resolve(assets, 'action-vectors.json');
const server = await createServer({ root, configFile: false, appType: 'custom',
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
try {
  const { taskActions } = await server.ssrLoadModule('/src/task-discovery.ts');
  const phrases = [...new Set(taskActions.flatMap(action => [action.title, ...action.examples]))];
  if (process.argv.includes('--check')) {
    const vectors = JSON.parse(await readFile(target, 'utf8'));
    if (Object.keys(vectors).length !== phrases.length || phrases.some(phrase =>
      typeof vectors[phrase] !== 'string' || Buffer.from(vectors[phrase], 'base64').length !== 512 * 4)) {
      throw new Error('Action vectors are out of date. Run node scripts/update-task-vectors.mjs.');
    }
  } else {
    env.allowRemoteModels = false;
    env.useFSCache = false;
    env.localModelPath = assets;
    const encode = await pipeline('feature-extraction', 'bge-small-zh-v1.5', { dtype: 'q8', local_files_only: true });
    const vectors = {};
    for (const phrase of phrases) {
      const embedding = await encode(phrase, { pooling: 'cls', normalize: true });
      vectors[phrase] = Buffer.from(embedding.data.buffer, embedding.data.byteOffset, embedding.data.byteLength).toString('base64');
      embedding.dispose();
    }
    await encode.dispose();
    await writeFile(target, JSON.stringify(vectors, null, 2) + '\n');
  }
  console.log(`Verified ${phrases.length} task phrases across ${taskActions.length} actions.`);
} finally {
  await server.close();
}
