import { displayFixture, serviceTest } from '../scripts/service-fixture.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { Readable } from 'node:stream';
import { ftpFixture } from '../electron/ftp-fixture.mjs';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { createLanWorkspaces } from './lan-workspaces.mjs';

async function setup(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'devkit-session-'));
  const plugins = createOfficialPluginStore({ directory:path.join(dir, 'drivers'), catalogFile:path.resolve('test/fixtures/v1-signed.json') });
  const lan = await createLanWorkspaces(dir, undefined, plugins);
  t.after(async () => { lan.close(); await rm(dir, { recursive: true, force: true }); });
  return { dir, lan, plugins:process.env.DEVKIT_TEST_PLUGINS==='1' ? plugins : undefined };
}
async function install(plugins, id) {
  const { testPackage } = await import('../scripts/test-plugins.mjs');
  await plugins.importFile(await testPackage(id));
  assert.throws(() => plugins.publicFile(id, 'server/driver.mjs'));
}
async function listen(t, accept) {
  const server = createServer(accept).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return server.address().port;
}

serviceTest('VNC remembers passwords per endpoint across restarts and protects newer credentials from stale sessions', async t => {
  const { lan, dir } = await setup(t);
  await displayFixture(t, lan);
  const port = await listen(t, socket => socket.resume());
  const [host] = await lan.hostRequest('save', { name: 'fixture', mode: 'vnc', address: '127.0.0.1', port });
  const session = await lan.hostRequest('vnc-open', host);
  assert.equal(await lan.hostRequest('vnc-password-read', session), '');
  const [saved] = await lan.hostRequest('vnc-password-save', { ...session, password: 'fixture-secret' });
  assert.equal(saved.hasPassword, true);
  assert.equal(saved.secret, undefined);
  assert.ok(!(await readFile(path.join(dir, 'lan-hosts', 'connections.json'), 'utf8')).includes('fixture-secret'));
  await assert.rejects(lan.hostRequest('vnc-password-save', { ...session, password: '' }), /变更/);
  lan.close();

  const next = await createLanWorkspaces(dir);
  await displayFixture(t, next);
  try {
    const reopened = await next.hostRequest('vnc-open', host);
    assert.equal(await next.hostRequest('vnc-password-read', reopened), 'fixture-secret');
    await assert.rejects(next.hostRequest('vnc-password-read', reopened, undefined, { token: 'visitor', ensureCurrent() {} }));
    await next.hostRequest('vnc-password-save', { ...reopened, password: '' });
    const [cleared] = await next.hostRequest('list');
    assert.equal(cleared.hasPassword, false);
    const [edited] = await next.hostRequest('save', { ...host, password: 'edited-secret' });
    const [moved] = await next.hostRequest('save', { ...edited, address: 'localhost' });
    assert.notEqual(moved.id, host.id);
    assert.equal(moved.hasPassword, false);
  } finally { next.close(); }
});

test('Telnet negotiates interrupted IAC sequences, resizes and writes configured line endings', async t => {
  const { lan, plugins } = await setup(t);
  const accepted = Promise.withResolvers();
  const received = [];
  const port = await listen(t, socket => {
    socket.on('data', data => received.push(data));
    accepted.resolve(socket);
  });
  const [host] = await lan.hostRequest('save', { name: 'console', mode: 'telnet', address: '127.0.0.1', port, terminalType: 'vt100', lineEnding: 'cr' });
  await assert.rejects(lan.hostRequest('terminal-open', host), /Telnet 终端/);
  if (!plugins) return;
  await install(plugins, 'telnet');
  const session = await lan.hostRequest('terminal-open', { id: host.id, cols: 100, rows: 40 });
  await assert.rejects(plugins.change('telnet','disable'), /正在处理任务/);
  const peer = await accepted.promise;
  peer.write(Buffer.from([255,253]));
  await delay(10);
  peer.write(Buffer.from([24,255,250,24,1,255,240,255,253,31,65,13,0,66]));
  let output = '';
  for (let i = 0; i < 60 && !output; i++) {
    await delay(10);
    output += Buffer.from((await lan.hostRequest('terminal-read', session)).data, 'base64').toString();
  }
  assert.equal(output, 'A\rB');
  await lan.hostRequest('terminal-resize', { ...session, cols: 132, rows: 49 });
  await lan.hostRequest('terminal-input', { ...session, text: 'go\r' });
  for (let i = 0; i < 60 && !Buffer.concat(received).includes('go\r\0'); i++) await delay(10);
  const wire = Buffer.concat(received);
  assert.ok(wire.includes('vt100'));
  assert.ok(wire.includes(Buffer.from([255,250,31,0,132,0,49,255,240])));
  assert.ok(wire.includes('go\r\0'));
  await lan.hostRequest('terminal-close', session);
  await plugins.change('telnet', 'disable');
  await assert.rejects(lan.hostRequest('terminal-open',host), /Telnet 终端/);
  await plugins.change('telnet', 'enable');
  const next = await lan.hostRequest('terminal-open',host);
  await lan.hostRequest('terminal-close',next);
  await plugins.change('telnet', 'uninstall');
  assert.equal((await lan.hostRequest('list'))[0].id, host.id);
});

test('serial sessions use saved line settings and remain desktop-local', async t => {
  const { lan, plugins } = await setup(t);
  const [host] = await lan.hostRequest('save', { mode: 'serial', name: 'line', address: 'com3', baudRate: 9600, dataBits: 7, stopBits: 2, parity: 'odd', flowControl: 'software', lineEnding: 'lf' });
  assert.equal(host.address, 'COM3');
  assert.deepEqual(lan.sharedHosts(false, {}), []);
  await assert.rejects(lan.hostRequest('serial-list'), /串口驱动/);
  await assert.rejects(lan.hostRequest('terminal-open', host), /串口驱动/);
  await assert.rejects(lan.hostRequest('terminal-open', { id: host.id }, undefined, { token: 'guest', ensureCurrent() {} }), /桌面/);
  if (!plugins) return;
  const id = 'serial-driver-' + process.platform + '-' + process.arch;
  await install(plugins, id);
  try { assert.ok(Array.isArray(await lan.hostRequest('serial-list'))); }
  catch (error) {
    if (process.platform !== 'linux' || !error.message.includes('驱动不可用')) throw error;
  }
  await plugins.change(id, 'uninstall');
  assert.equal((await lan.hostRequest('list'))[0].baudRate, 9600);
});

test('passive FTP sessions save login, start directory and transfer files through the workspace', async t => {
  const { lan, dir, plugins } = await setup(t);
  const ftp = await ftpFixture(), { port, files } = ftp;
  t.after(() => ftp.close());
  const [host] = await lan.hostRequest('save', { mode: 'ftp', name: 'files', address: '127.0.0.1', port, user: 'reader', password: 'demo', startDirectory: '/incoming' });
  assert.equal(host.hasPassword, true);
  assert.equal(host.password, undefined);
  await assert.rejects(lan.hostRequest('file-open',host), /FTP 与 FTPS/);
  if (!plugins) return;
  await install(plugins, 'file-transfer');
  const session = await lan.hostRequest('file-open', { id: host.id });
  await assert.rejects(plugins.change('file-transfer', 'uninstall'), /正在处理任务/);
  assert.deepEqual(ftp.credentials(), ['reader','demo','/incoming']);
  const listing = await lan.hostRequest('file-list', session);
  assert.equal(listing.entries[0].path, '/incoming/readme.txt');
  const dest = path.join(dir, 'download.txt');
  await lan.hostRequest('file-download', { ...session, path: listing.entries[0].path }, dest);
  assert.equal(await readFile(dest, 'utf8'), 'hello');
  const signal = AbortSignal.timeout(2000);
  const web = { token: 'visitor', ensureCurrent() {} };
  const webFile = await lan.hostRequest('file-open', { id: host.id }, undefined, web);
  let downloaded;
  await lan.hostRequest('file-download', { ...webFile, path: listing.entries[0].path }, { signal, async download(name, stream) {
    assert.equal(name, 'readme.txt');
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    downloaded = Buffer.concat(chunks).toString();
  } }, web);
  assert.equal(downloaded, 'hello');
  await lan.hostRequest('file-upload', { ...webFile, path: listing.directory }, {
    name: 'web.txt', input: Readable.from([Buffer.from('visitor')]), signal,
  }, web);
  assert.equal(files.get('/incoming/web.txt').toString(), 'visitor');
  await lan.hostRequest('terminal-close', webFile, undefined, web);
  await writeFile(dest, 'uploaded');
  await lan.hostRequest('file-upload', { ...session, path: listing.directory }, dest);
  assert.equal(files.get('/incoming/download.txt').toString(), 'uploaded');
  await assert.rejects(lan.hostRequest('file-upload', { ...session, path: listing.directory }, dest), /同名/);
  await lan.hostRequest('terminal-close', session);
  await plugins.change('file-transfer','uninstall');
  assert.equal((await lan.hostRequest('list'))[0].hasPassword, true);
});
