// Module workers receive the policy of their own script response.
export const taskWorkerPath = 'task-search/worker.js';
export const taskWorkerCsp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
const modelFolder = 'task-search/bge-small-zh-v1.5';
export const searchStaticFiles = [
  ...['config.json', 'tokenizer_config.json', 'tokenizer.json', 'onnx/model_quantized.onnx', 'LICENSE.txt'].map(name => modelFolder + '/' + name),
  'task-search/action-vectors.json', 'licenses/task-search.txt',
];

const types = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm',
  css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2',
};

export function assetHeaders(file) {
  return {
    'Content-Type': types[file.split('.').pop()] ?? 'application/octet-stream',
    ...(file === taskWorkerPath && { 'Content-Security-Policy': taskWorkerCsp }),
  };
}
