// Run after building the frontend and the Rust entry point.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { browserAssets } from '../../../server/browser-http.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const temp = await mkdtemp(path.join(tmpdir(), 'devkit-portal-parity-'));
const log = path.join(temp, 'fallback.log');
const children = [];

async function start(name, program, args) {
  const reserve = net.createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const { port } = reserve.address();
  await new Promise(resolve => reserve.close(resolve));
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(?:DEVKIT_|RUST_ANYTHING_)/i.test(key)));
  const child = spawn(program, args, { cwd: root, windowsHide: true, env: {
    ...env, HOST: '127.0.0.1', PORT: String(port), DEVKIT_PROJECT_PASSWORD: 'local-test-only',
    DEVKIT_PROJECT_DATA: path.join(temp, name), DEVKIT_SHARE_PROJECTS: 'true',
    ...(name === 'rust' ? { RUST_ANYTHING_FALLBACK_LOG: log } : {}),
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

try {
  const reference = await start('reference', process.execPath, ['server/start.mjs']);
  const binary = path.join(root, 'rust/app/target/debug', process.platform === 'win32' ? 'start.exe' : 'start');
  const rust = await start('rust', process.argv[2] || binary, []);
  const files = await browserAssets(path.join(root, 'dist'), 'portal.html');
  const js = [...files].find(file => file.endsWith('.js'));
  const css = [...files].find(file => file.endsWith('.css'));
  assert.ok(js && css);
  const tests = [
    ['GET', '/', {}, true], ['HEAD', '/', {}, true], ['GET', js + '?v=2', {}, true],
    ['HEAD', js, {}, true], ['GET', css, {}, true], ['GET', '/missing-asset.txt', {}, true],
    ['HEAD', '/.vite/manifest.json', {}, true], ['GET', '/index.html', {}, true],
    ['GET', '/portal.html', {}, true], ['GET', '/transfer.html', {}, true],
    ['GET', '/', { origin: 'http://foreign.invalid' }, true],
    ['GET', '/', { host: 'foreign.invalid' }, false], ['POST', '/', {}, false],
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
    const expected = await request(reference, method, url, headers);
    const actual = await request(rust, method, url, headers);
    assert.deepEqual(actual, expected, method + ' ' + url);
    count += local ? 0 : 1;
    assert.equal(await fallbackCount(), count, 'route ownership for ' + method + ' ' + url);
  }
  // A real project session mixed with the other cookies still belongs to the original.
  async function readSignedInSession(port) {
    const login = await request(port, 'POST', '/api/projects/login', {
      origin: 'http://127.0.0.1:' + port, 'content-type': 'application/json',
    }, JSON.stringify({ password: 'local-test-only' }));
    assert.equal(login.status, 200);
    const sessionCookie = login.headers['set-cookie'][0].split(';')[0];
    return request(port, 'GET', '/api/sharing/session', { cookie: 'theme=dark; ' + sessionCookie });
  }
  const signedIn = await readSignedInSession(rust);
  assert.deepEqual(signedIn, await readSignedInSession(reference));
  assert.equal(JSON.parse(signedIn.body).authenticated, true);
  assert.equal(await fallbackCount(), count + 2, 'login and authenticated session both use original state');
  const native = tests.filter(([, , , local]) => local).length;
  console.log((tests.length + 1) + ' responses match, ' + native + ' answered in Rust.');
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
