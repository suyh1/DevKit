import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electron from 'electron';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { buildPlugins } from './dev-plugins.mjs';
import { prepareDevPlugins } from './dev-plugin-fixture.mjs';
import { createOfficialPluginStore } from '../server/official-plugins.mjs';

const repo = resolve(process.env.DEVKIT_PLUGINS_REPO || '../DevKit-Plugins');
const { ids } = await import(pathToFileURL(join(repo, 'scripts/desktop/layout.mjs')));
const sessionDir = await mkdtemp(join(tmpdir(), 'devkit-layout-'));
let server;
try {
  const buildDir = join(sessionDir, 'build');
  await buildPlugins(repo, buildDir, ids);
  const { directory, catalogFile, publicKey, packagesDir } = await prepareDevPlugins({buildDir, sessionDir, ids});
  const store = createOfficialPluginStore({directory, catalogFile, publicKey, devPackages: packagesDir});
  const snapshot = JSON.stringify(store.snapshot()).replaceAll('<', '\\u003c');
  server = await createServer({
    server: { host:'127.0.0.1', port:0, hmr:false, watch:null }, logLevel:'error',
    plugins: [{
      name: 'isolated-layout-test',
      transformIndexHtml() {
        // Keep the HTML charset declaration ahead of the large local catalog.
        return [{tag:'script',injectTo:'head',children:
          "window.devkitPlugins={request: async action => action==='snapshot' ? " + snapshot + " : [], onChange:()=>()=>{}};"}];
      },
      configureServer({middlewares}) {
        middlewares.use('/official-plugins/assets', async (request, response) => {
          try {
            const [, id, name] = request.url.split('?')[0].split('/');
            const bytes = await readFile(store.publicFile(id, name));
            response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript');
            response.end(bytes);
          } catch { response.writeHead(404).end(); }
        });
      },
    }],
  });
  await server.listen();
  const env = { ...process.env, DEVKIT_LAYOUT_URL:server.resolvedUrls.local[0], DEVKIT_LAYOUT_OUTPUT:process.argv[2] || '' };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [resolve('electron/layout-regression.cjs')], { env, stdio:'inherit', windowsHide:true });
  process.exitCode = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', code => resolve(code ?? 1)); });
} finally {
  await server?.close();
  await rm(sessionDir, {recursive:true,force:true,maxRetries:3});
}
