const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');

async function checkWindow() {
  const { app, BrowserWindow } = require('electron');
  const dir = process.env.DEVKIT_CLIPBOARD_FIXTURE;
  app.setPath('userData', join(dir, 'profile'));
  await app.whenReady();
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') console.error(message); });
  await window.loadFile(join(dir, 'index.html'));
  const web = window.webContents;
  web.debugger.attach('1.3');
  const count = await web.executeJavaScript('ClipboardFixture.count');
  assert.ok(count > 0);
  for (let i = 0; i < count; i++) {
    const issue = await web.executeJavaScript(`ClipboardFixture.open(${i}).then(() => '', e => e.message)`);
    assert.equal(issue, '', 'panel case ' + i + ': ' + issue);
    for (const type of ['rawKeyDown', 'keyUp']) {
      await web.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86 });
    }
    const error = await web.executeJavaScript(`ClipboardFixture.checkPaste(${i}).then(() => '', e => e.message)`);
    assert.equal(error, '', 'paste case ' + i + ': ' + error);
  }
  console.log(`${count} clipboard cases matched the original through the panel and trusted paste events`);
  app.exit(0);
}

async function run() {
  const dir = mkdtempSync(join(tmpdir(), 'devkit-clipboard-test-'));
  try {
    const { build } = await import('vite');
    const { default: react } = await import('@vitejs/plugin-react');
    await build({ root: resolve(__dirname, '../../..'), configFile: false, publicDir: false, logLevel: 'warn', plugins: [react()],
      define: { 'process.env.NODE_ENV': '"production"' },
      build: { target: 'es2022', outDir: dir, emptyOutDir: false, lib: { entry: join(__dirname, 'session.mjs'), name: 'ClipboardFixture', formats: ['iife'], fileName: () => 'fixture.js' } } });
    const { csp } = require('../../../electron/security.json');
    writeFileSync(join(dir, 'index.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><div id="panel"></div><button id="screen">会话</button><script src="fixture.js"></script>`);
    const env = { ...process.env, DEVKIT_CLIPBOARD_FIXTURE: dir };
    delete env.ELECTRON_RUN_AS_NODE;
    execFileSync(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true, timeout: 45000 });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.versions.electron) checkWindow().catch(error => { console.error(error); require('electron').app.exit(1); });
else run().catch(error => { console.error(error); process.exitCode = 1; });
