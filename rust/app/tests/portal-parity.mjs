// Run after building the frontend and the Rust entry point.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { browserAssets } from '../../../server/browser-http.mjs';
import { configGroup } from '../../../server/config-layout.mjs';
import { createProjectHost } from '../../../server/project-host.mjs';
import { createProjectStore } from '../../../server/project-store.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const temp = await mkdtemp(path.join(tmpdir(), 'devkit-portal-parity-'));
const log = path.join(temp, 'fallback.log');
const children = [];

async function freePort() {
  const reserve = net.createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const { port } = reserve.address();
  await new Promise(resolve => reserve.close(resolve));
  return port;
}

async function start(name, program, args, extraEnv = {}) {
  const port = await freePort();
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(?:DEVKIT_|RUST_ANYTHING_)/i.test(key) && !(name === 'preview' && /^path$/i.test(key))));
  const child = spawn(program, args, { cwd: name === 'preview' ? temp : root, windowsHide: true, env: {
    ...env, HOST: '127.0.0.1', PORT: String(port), DEVKIT_PROJECT_PASSWORD: 'local-test-only',
    DEVKIT_PROJECT_DATA: path.join(temp, name), DEVKIT_SHARE_PROJECTS: 'true', DEVKIT_PROJECT_EDIT: 'true',
    ...(name === 'rust' ? { RUST_ANYTHING_FALLBACK_LOG: log } : {}),
    ...extraEnv,
  }});
  children.push(child);
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => output += data);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && child.exitCode === null) {
    const result = await request(port, 'GET', '/').catch(() => null);
    if (result?.status === 200) return port;
    await delay(80);
  }
  throw new Error(name + ' startup failed: ' + output);
}

function request(port, method, target, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, path: target, method, headers, agent: false}, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        const headers = { ...res.headers };
        for (const name of ['date','connection','transfer-encoding','keep-alive']) delete headers[name];
        resolve({status: res.statusCode, headers, body: Buffer.concat(chunks)});
      } catch (error) { reject(error); }
    });
    req.on('error', reject);
    req.end(body);
  });
}

// Pin the MIME values independently: the Node service and the native binary
// now use the same Rust table. Exercise both on disk, including empty files.
async function checkFixture(binary) {
  const dist = path.join(temp, 'fixture-dist');
  await mkdir(path.join(dist, 'assets'), { recursive: true });
  await mkdir(path.join(dist, '.vite'));
  const fixtures = [
    ['page.html', 'text/html; charset=utf-8'], ['bundle.js', 'text/javascript'], ['style.css', 'text/css'],
    ['logo.svg', 'image/svg+xml'], ['icon.png', 'image/png'], ['preview.webp', 'image/webp'],
    ['uppercase.JS', 'application/octet-stream'], ['module.wasm', 'application/octet-stream'], ['empty', 'application/octet-stream'],
  ];
  const contents = Buffer.from([0, 1, 127, 128, 255]);
  const files = fixtures.map(([name]) => 'assets/' + name);
  await writeFile(path.join(dist, 'portal.html'), 'fixture');
  for (const file of files) await writeFile(path.join(dist, file), file === 'assets/empty' ? Buffer.alloc(0) : contents);
  await writeFile(path.join(dist, '.vite/manifest.json'), JSON.stringify({ 'portal.html': { file: 'portal.html', assets: files } }));
  const store = await createProjectStore(path.join(temp, 'fixture-data'));
  const host = await createProjectHost(store, dist);
  try {
    const reference = await freePort();
    await host.start({ host: '127.0.0.1', port: reference, shareProjects: true, password: 'local-test-only' });
    const native = await start('preview', binary, ['--portal-preview', dist], { PATH: temp });
    for (const [i, file] of files.entries()) {
      for (const method of ['GET', 'HEAD']) {
        const expected = await request(reference, method, '/' + file);
        assert.equal(expected.status, 200);
        assert.equal(expected.headers['content-type'], fixtures[i][1]);
        assert.equal(expected.headers['content-length'], undefined);
        assert.deepEqual(expected.body, method === 'HEAD' || file === 'assets/empty' ? Buffer.alloc(0) : contents);
        assert.deepEqual(await request(native, method, '/' + file), expected, method + ' ' + file);
      }
    }
    // Both servers already loaded the manifest. HEAD must still check the file.
    await rm(path.join(dist, files[0]));
    for (const method of ['GET', 'HEAD']) {
      assert.equal((await request(reference, method, '/' + files[0])).status, 400);
      assert.equal((await request(native, method, '/' + files[0])).status, 503, 'standalone fallback');
    }
    console.log(`Fixture: ${2 * files.length} GET/HEAD responses match Node and its original MIME table; missing file not served.`);
  } finally {
    await host.stop();
    await store.close();
  }
}

try {
  const reference = await start('reference', process.execPath, ['server/start.mjs']);
  const binary = path.join(root, 'rust/app/target/debug', process.platform === 'win32' ? 'start.exe' : 'start');
  const rust = await start('rust', process.argv[2] || binary, []);
  const files = await browserAssets(path.join(root, 'dist'), 'portal.html');
  const js = [...files].find(file => file.endsWith('.js'));
  const css = [...files].find(file => file.endsWith('.css'));
  assert.ok(js && css);
  const sized = await Promise.all([...files].filter(file => /^\/assets\/[\w.-]+$/.test(file)).map(async file =>
    ({ file, size: (await stat(path.join(root, 'dist', file))).size })));
  const largest = sized.sort((a, b) => b.size - a.size)[0];
  const encoded = largest.file.replace(/[^/]+$/, leaf => '%' + leaf.charCodeAt(0).toString(16) + leaf.slice(1));
  const tests = [
    ['GET', '/', {}, true], ['HEAD', '/', {}, true], ['GET', js + '?v=2', {}, true],
    ['HEAD', js, {}, true], ['GET', css, {}, true], ['GET', '/missing-asset.txt', {}, true],
    ['GET', encoded + '?v=3', { range: 'bytes=0-20' }, true], ['HEAD', encoded, {}, true],
    ['GET', '/assets/%6dissing-build-asset.js', {}, true],
    ['HEAD', '/.vite/manifest.json', {}, true], ['GET', '/index.html', {}, true],
    ['GET', '/portal.html', {}, true], ['GET', '/transfer.html', {}, true],
    ['GET', '/', { origin: 'http://foreign.invalid' }, true],
    ['GET', '/', { host: 'foreign.invalid' }, false], ['POST', '/', {}, true],
    ['POST', '/api/projects/login', {}, true],
    ['POST', '/api/sharing/logout', { origin: 'null' }, true],
    ['PUT', '/api/projects/state', { origin: 'self' }, true],
    ['PATCH', '/api/projects/state', { origin: 'http://foreign.invalid' }, true],
    ['DELETE', '/api/sharing/session', { origin: 'self' }, true],
    ['OPTIONS', '/missing', { origin: 'self' }, true],
    ['POST', '/api/projects/logout', { origin: 'self' }, false],
    ['POST', '/api/x/../../mock/absent', {}, false],
    ['GET', '/', { cookie: 'unrelated=x' }, true], ['GET', '/api/sharing/session', {}, true],
    ['GET', '/api/projects/session?ts=1', {}, true], ['HEAD', '/api/sharing/session', {}, true],
    ['GET', '/api/projects/state', {}, true], ['GET', '/api/projects/state', { cookie: 'unrelated=x' }, true],
    ['GET', '/api/projects/../sharing/session', {}, true], ['GET', '/api/', {}, true],
    ['GET', '/api/projects/', {}, true], ['GET', '/api//session', {}, true],
    ['GET', '/api/%E7%95%8C%20%E9%9D%A2/session', {}, true], ['HEAD', '/api/%C2%A0', {}, true],
    ['GET', '/api/sharing/%73ession', {}, true], ['GET', '/api/projects%2Fsession', {}, true],
    ['GET', '/api/x/%2e%2e/sharing/session', {}, true], ['GET', '/api/%zz', {}, true],
    ['GET', '/api/x/../../mock/absent', {}, false],
    ['GET', '/api/sharing/session', { cookie: 'theme=dark; devkit_project_session=invalid' }, false],
    ['GET', '/mock/absent', {}, false], ['GET', '/%2e%2e/server/start.mjs', {}, false],
  ];
  const fallbackCount = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).length;
  let count = await fallbackCount();
  for (const [method, url, headers, local] of tests) {
    const forServer = port => headers.origin === 'self'
      ? { ...headers, origin: 'http://127.0.0.1:' + port } : headers;
    const expected = await request(reference, method, url, forServer(reference));
    const actual = await request(rust, method, url, forServer(rust));
    assert.deepEqual(actual, expected, method + ' ' + url);
    count += local ? 0 : 1;
    assert.equal(await fallbackCount(), count, 'route ownership for ' + method + ' ' + url);
  }
  // A real project session mixed with the other cookies still belongs to the original.
  async function readSignedInSession(port, directory) {
    const login = await request(port, 'POST', '/api/projects/login', {
      origin: 'http://127.0.0.1:' + port, 'content-type': 'application/json',
    }, JSON.stringify({ password: 'local-test-only' }));
    assert.equal(login.status, 200);
    const sessionCookie = login.headers['set-cookie'][0].split(';')[0];
    const state = await request(port, 'GET', '/api/projects/state', { cookie: sessionCookie });
    assert.equal(state.status, 200);
    const data = JSON.parse(state.body);
    data.profiles[0].name = '匿名写入校验';
    const manifest = path.join(await configGroup(path.join(temp, directory), 'projects'), 'projects.json');
    const before = await readFile(manifest);
    const denied = await request(port, 'PUT', '/api/projects/state', {
      origin: 'http://127.0.0.1:' + port, 'content-type': 'application/json',
    }, JSON.stringify({ data, revision: data.revision }));
    assert.equal(denied.status, 401);
    assert.deepEqual(await readFile(manifest), before);
    assert.deepEqual(await request(port, 'GET', '/api/projects/state', { cookie: sessionCookie }), state);
    const headers = { cookie: 'theme=dark; ' + sessionCookie };
    const asset = await request(port, 'GET', encoded, headers);
    const head = await request(port, 'HEAD', '/', headers);
    return { asset, head, session: await request(port, 'GET', '/api/sharing/session', headers) };
  }
  const signedIn = await readSignedInSession(rust, 'rust');
  assert.deepEqual(signedIn, await readSignedInSession(reference, 'reference'));
  assert.equal(JSON.parse(signedIn.session.body).authenticated, true);
  assert.equal(signedIn.asset.body.length, largest.size);
  assert.equal(await fallbackCount(), count + 6, 'login and five authenticated reads use original state, including static GET/HEAD');
  const native = tests.filter(([, , , local]) => local).length;
  console.log((tests.length + 3) + ' responses match, ' + native + ' answered in Rust; encoded asset: ' + largest.size + ' bytes.');

  // An installed Node on the test runner must not be available to the preview process.
  const previewArgs = ['--portal-preview', path.join(root, 'dist')];
  const preview = await start('preview', process.argv[2] || binary, previewArgs, { PATH: temp });
  for (const [method, url] of [['GET', '/'], ['HEAD', css], ['GET', js], ['GET', '/api/sharing/session']]) {
    assert.deepEqual(await request(preview, method, url), await request(reference, method, url), url);
  }
  for (const [method, url, headers] of [
    ['POST', '/api/sharing/login', { origin: 'http://127.0.0.1:' + preview }],
    ['GET', '/api/projects/state', { cookie: 'devkit_project_session=' + 'a'.repeat(64) }],
    ['GET', '/', { host: 'foreign.invalid' }],
  ]) assert.equal((await request(preview, method, url, headers)).status, 503);
  const invalid = spawnSync(process.argv[2] || binary, ['--portal-preview', temp], {
    cwd: temp, env: { ...process.env, PORT: '0' }, windowsHide: true,
  });
  assert.equal(invalid.status, 1, 'refuse to start an incomplete preview');
  assert.ok(!(await readdir(temp)).includes('preview'), 'preview must not initialize a project store');
  console.log('Standalone preview served original HTML, CSS, JavaScript and anonymous session with Node off PATH.');
  await checkFixture(process.argv[2] || binary);
} finally {
  for (const child of children.reverse()) {
    if (child.exitCode !== null || !child.pid) continue;
    const closed = once(child, 'close');
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {windowsHide: true});
    else child.kill('SIGTERM');
    await closed;
  }
  await rm(temp, {recursive: true, force: true});
}
