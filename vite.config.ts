import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import security from './electron/security.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { searchStaticFiles, taskWorkerCsp, taskWorkerPath } from './shared/web-assets.mjs';

const searchEntry = 'src/task-semantic.worker.ts';

export default defineConfig({
  plugins: [react(), {
    name: 'offline-task-search',
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        response.setHeader('Content-Security-Policy', request.url?.split('?')[0] === '/' + taskWorkerPath ? taskWorkerCsp : security.csp);
        next();
      });
    },
    async writeBundle({ dir }) {
      if (!dir) return;
      const manifestFile = path.join(dir, '.vite/manifest.json');
      const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
      const worker = manifest[searchEntry];
      for (const asset of searchStaticFiles) {
        const bytes = await readFile(path.join(dir, asset));
        if (asset.endsWith('.onnx') && createHash('sha256').update(bytes).digest('hex') !== '15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc') {
          throw new Error('Offline search model checksum mismatch.');
        }
      }
      worker.assets = [...new Set([...(worker.assets ?? []), ...searchStaticFiles])];
      for (const page of ['index.html', 'portal.html']) {
        manifest[page].dynamicImports = [...new Set([...(manifest[page].dynamicImports ?? []), searchEntry])];
      }
      await writeFile(manifestFile, JSON.stringify(manifest, null, 2));
    },
  }],
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: path.resolve('node_modules/onnxruntime-web/dist/ort.wasm.min.mjs') }] },
  base: './',
  clearScreen: false,
  worker: { format: 'es' },
  server: { port: 1420, strictPort: true },
  preview: { port: 1421, strictPort: true },
  build: { target: 'es2022', manifest: true, rolldownOptions: {
    input: { app: 'index.html', portal: 'portal.html', transfer: 'transfer.html', desktopMessage: 'desktop-message.html', taskSemantic: searchEntry },
    output: { entryFileNames: entry => entry.name === 'taskSemantic' ? taskWorkerPath : 'assets/[name]-[hash].js' },
  } },
});
