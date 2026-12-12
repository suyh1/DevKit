// Module workers receive the policy of their own script response.
export const taskWorkerCsp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
const types = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm',
  css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2',
};

export function assetHeaders(file) {
  return {
    'Content-Type': types[file.split('.').pop()] ?? 'application/octet-stream',
    ...(/^official-plugins\/assets\/[a-z0-9-]+\/worker\.js$/.test(file) && { 'Content-Security-Policy': taskWorkerCsp }),
  };
}
