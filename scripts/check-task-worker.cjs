// Run the shipped WASM worker on both the desktop origin and the portal's asset allowlist.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createServer } = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const electron = require('electron');

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'devkit-search-check-'));
  try {
    const env = { ...process.env, DEVKIT_SEARCH_DIST: path.join(profile, 'site'), DEVKIT_SEARCH_BATCH: process.argv[2] || '' };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = require('node:child_process').spawnSync(electron, [`--user-data-dir=${profile}`, __filename],
      { env, windowsHide: true, stdio: 'inherit', timeout: 160_000 });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
  }
} else {
  const { app, protocol, session, BrowserWindow } = electron;
  const { assetPath, csp } = require('../electron/policy.cjs');
  const dist = process.env.DEVKIT_SEARCH_DIST;
  protocol.registerSchemesAsPrivileged([{ scheme: 'devkit', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP devkit-search.test 127.0.0.1');
  app.commandLine.appendSwitch('no-proxy-server');
  app.disableHardwareAcceleration();
  app.enableSandbox();
  app.whenReady().then(async () => {
    const { assetHeaders } = await import('../shared/web-assets.mjs');
    const portal = await import('../server/browser-http.mjs');
    const { createOfficialPluginStore } = await import('../server/official-plugins.mjs');
    const catalogFile = path.resolve(__dirname, '../test/fixtures/v1-signed.json');
    const store = createOfficialPluginStore({ catalogFile, directory: path.join(dist,'plugins') });
    const fixture = store.list().find(p => p.id === 'task-search');
    await store.importFile(path.resolve(__dirname, '../artifacts/test-plugins', fixture.filename));
    const prefix = 'official-plugins/assets/task-search/';
    const source = key => {
      assert.ok(key.startsWith(prefix));
      return store.publicFile('task-search', key.slice(prefix.length));
    };
    const page = '<!doctype html><meta charset="utf-8"><title>DevKit</title>';
    protocol.handle('devkit', async request => {
      const file = assetPath(dist, request.url);
      if (!file) return new Response(null, { status: 403 });
      const key = path.relative(dist, file).split(path.sep).join('/');
      return new Response(key === 'index.html' ? page : await fs.promises.readFile(source(key)), {
        headers: { 'Content-Security-Policy': csp, ...assetHeaders(key) },
      });
    });
    const host = createServer(async (request, response) => {
      response.setHeader('Content-Security-Policy', portal.csp);
      if (request.url === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html' }).end(page);
      } else if (request.url.startsWith('/' + prefix)) {
        const key = request.url.slice(1), file = source(key);
        await portal.serveAsset(path.dirname(file), path.basename(file), request, response, key);
      } else response.writeHead(404).end();
    });
    host.listen(0, '127.0.0.1');
    await once(host, 'listening');
    const local = 'http://devkit-search.test:' + host.address().port + '/';
    const remote = [];
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      const external = !details.url.startsWith(local) && !details.url.startsWith('devkit://app/');
      if (external) remote.push(details.url);
      done({ cancel: external });
    });
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    for (const url of ['devkit://app/index.html', local]) {
      await win.loadURL(url);
      if (url === local) assert.equal(await win.webContents.executeJavaScript('isSecureContext'), false);
      const scores = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const worker = new Worker('/official-plugins/assets/task-search/worker.js', {type:'module'});
        const timeout = setTimeout(() => reject(new Error('Search worker timed out')), 20000);
        worker.onerror = event => reject(new Error(event.message));
        worker.onmessage = event => {clearTimeout(timeout); resolve(event.data.scores); worker.terminate()};
        worker.postMessage({type:'catalog', phrases:[['排查端口占用'], ['压小图片文件']], assets:new URL('/official-plugins/assets/task-search/', location.href).href});
        worker.postMessage({type:'query', id:1, query:'哪个程序监听了这个端口'});
      })`);
      assert.equal(scores?.length, 2, url);
      assert.ok(scores[0] > scores[1] + 0.1, JSON.stringify(scores));
      console.log('Offline worker passed', new URL(url).protocol, scores.map(score => score.toFixed(3)).join(', '));
    }
    const batch = process.env.DEVKIT_SEARCH_BATCH;
    if (batch) {
      const input = JSON.parse(fs.readFileSync(batch, 'utf8'));
      const result = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const { phrases, queries } = ${JSON.stringify(input)};
        const worker = new Worker('/official-plugins/assets/task-search/worker.js', {type:'module'});
        const scores = [];
        worker.onerror = e => reject(new Error(e.message));
        worker.onmessage = ({data}) => {
          if (!data.scores) return reject(new Error('No model scores'));
          scores[data.id] = data.scores;
          if (data.id === queries.length - 1) { worker.terminate(); resolve(scores); }
        };
        worker.postMessage({type:'catalog', phrases, assets:new URL('/official-plugins/assets/task-search/', location.href).href});
        queries.forEach((query,id) => worker.postMessage({type:'query',id,query}));
      })`);
      fs.writeFileSync(batch,JSON.stringify(result));
    }
    await store.change('task-search','disable');
    assert.throws(() => source(prefix + 'worker.js'));
    assert.deepEqual(remote, []);
    win.destroy();
    host.close();
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}
