import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { prepareUI } from './scripts/ui-sources.mjs';
import security from './electron/security.json' with { type: 'json' };
// Vite records each worker entry as an asset, but its split imports belong
// to a separate build. Link only that worker's output to its importing chunk
// so portal and transfer retain their independent manifest allowlists.
const workerFiles = new Map<string,string[]>();
export default defineConfig({
  plugins: [react(), {
    name: 'verified-ui-sources',
    async config(_config, env) {
      if (!env.isPreview) await prepareUI();
    },
  }, {
    name: 'runtime-chunks',
    enforce: 'post',
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const assets = chunk.viteMetadata?.importedAssets;
        if (!assets) continue;
        for (const name of assets)
          for (const file of workerFiles.get(name) ?? []) assets.add(file);
      }
      const files = Object.keys(bundle).filter(name => name.startsWith('assets/')).sort();
      this.emitFile({ type: 'asset', fileName: '.vite/runtime-chunks.json', source: JSON.stringify(files) });
    },
  }, {
    name: 'preview-security',
    configurePreviewServer(server) {
      server.middlewares.use((_request, response, next) => {
        response.setHeader('Content-Security-Policy', security.csp);
        next();
      });
    },
  }],
  base: './',
  clearScreen: false,
  worker: {
    format: 'es',
    plugins: () => [{
      name: 'worker-manifest',
      generateBundle(_, bundle) {
        const entry = Object.values(bundle).find(file => file.type === 'chunk' && file.isEntry);
        if (entry) workerFiles.set(entry.fileName,
          Object.keys(bundle).filter(name => name !== entry.fileName && name.startsWith('assets/') && !name.endsWith('.map')));
      },
    }],
  },
  server: { port: 1420, strictPort: true },
  preview: { port: 1421, strictPort: true },
  build: { target: 'es2022', manifest: true, rolldownOptions: {
    input: { app: 'index.html', portal: 'portal.html', transfer: 'transfer.html', desktopMessage: 'desktop-message.html' },
    output: {
      // Give dependencies with dotted entry names stable stems without
      // relaxing the shared desktop and server asset policy.
      chunkFileNames: chunk => {
        const source = chunk.facadeModuleId?.replaceAll('\\', '/');
        if (source?.endsWith('/border-beam/dist/index.es.js')) return 'assets/border-beam-[hash].js';
        if (source?.endsWith('/@zip.js/zip.js/index.js')) return 'assets/zip-reader-[hash].js';
        return 'assets/[name]-[hash].js';
      },
    },
  } },
});
