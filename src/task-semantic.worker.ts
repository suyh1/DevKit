import { env, pipeline } from '@huggingface/transformers';
import wasmModule from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import wasmBinary from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import type { SemanticRequest, SemanticResponse } from './task-semantic';
import { decodeActionVectors, scoreActionVectors } from './task-semantic-scoring';

async function loadCatalog(phrases: string[][], assets: string) {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = assets;
  env.useBrowserCache = false;
  const wasm = env.backends.onnx.wasm!;
  wasm.numThreads = 1;
  wasm.proxy = false;
  wasm.wasmPaths = { mjs: new URL(wasmModule, import.meta.url).href, wasm: new URL(wasmBinary, import.meta.url).href };
  const [encode, stored] = await Promise.all([
    pipeline('feature-extraction', 'bge-small-zh-v1.5', { dtype: 'q8', device: 'wasm', local_files_only: true }),
    fetch(new URL('action-vectors.json', assets)).then(async response => {
      if (!response.ok) throw new Error('无法载入搜索动作索引');
      return await response.json() as Record<string, string>;
    }),
  ]);
  return { encode, vectors: decodeActionVectors(phrases, stored) };
}

let catalog: Promise<Awaited<ReturnType<typeof loadCatalog>>> | undefined;
let previous = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<SemanticRequest>) => {
  if (data.type === 'catalog') {
    catalog = loadCatalog(data.phrases, data.assets);
    void catalog.catch(() => {}); // Each queued query receives a failed response if initialization fails.
    return;
  }
  previous = previous.then(async () => {
    const response: SemanticResponse = { id: data.id };
    try {
      const { encode, vectors } = (await catalog)!;
      const result = await encode(data.query, { pooling: 'cls', normalize: true });
      response.scores = scoreActionVectors(result.data as Float32Array, vectors);
      result.dispose();
    } catch {
      // The synchronous task and catalog search stays available during a load failure.
    }
    self.postMessage(response);
  });
};
